from django.contrib import messages
from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import PasswordChangeForm
from django.contrib.auth.models import User
from django.shortcuts import get_object_or_404, redirect, render
from hr.forms import (
    EmailLoginForm,
    InitialAdminSetupForm,
    SystemSettingForm,
    UserCreateForm,
    UserPermissionForm,
)
from hr.models import AuditLog, SystemSetting, UserProfile
from hr.permissions import admin_required, get_user_profile, log_audit
from hr.services.policy_defaults import ensure_default_leave_policies


def initial_setup_view(request):
    if User.objects.exists():
        return redirect("login")

    if request.method == "POST":
        form = InitialAdminSetupForm(request.POST)
        if form.is_valid():
            email = form.cleaned_data["email"].strip().lower()
            full_name = form.cleaned_data["full_name"].strip()
            parts = full_name.split(" ", 1)
            user = User.objects.create_user(
                username=email,
                email=email,
                password=form.cleaned_data["password"],
                first_name=parts[0],
                last_name=parts[1] if len(parts) > 1 else "",
                is_staff=True,
                is_superuser=True,
            )
            UserProfile.objects.create(
                user=user,
                role=UserProfile.ROLE_ADMIN,
                can_view_dashboard=True,
                can_view_employees=True,
                can_view_attendance=True,
                can_view_leave=True,
                can_view_comp_off=True,
                can_view_lop=True,
                can_view_reports=True,
                can_view_resigned=True,
                can_view_documents=True,
            )
            SystemSetting.get_solo()
            ensure_default_leave_policies()
            login(request, user)
            log_audit(user, "CREATE", "User", user.id, "Initial HR Administrator account created")
            messages.success(request, "Welcome! Your Administrator account is ready.")
            return redirect("dashboard")
    else:
        form = InitialAdminSetupForm()

    return render(request, "hr/setup.html", {"form": form})


def login_view(request):
    if request.user.is_authenticated:
        return redirect("dashboard")

    if request.method == "POST":
        form = EmailLoginForm(request.POST)
        if form.is_valid():
            email = form.cleaned_data["email"].strip().lower()
            password = form.cleaned_data["password"]
            user_obj = User.objects.filter(email__iexact=email).first() or User.objects.filter(username__iexact=email).first()
            user = None
            if user_obj:
                user = authenticate(request, username=user_obj.username, password=password)
            if user is not None and user.is_active:
                login(request, user)
                get_user_profile(user)
                ensure_default_leave_policies()
                log_audit(user, "LOGIN", "User", user.id, "User signed in")
                next_url = request.GET.get("next") or "dashboard"
                return redirect(next_url)
            messages.error(request, "Invalid email address or password, or account is inactive.")
    else:
        form = EmailLoginForm()

    return render(request, "hr/login.html", {"form": form})


@login_required
def logout_view(request):
    if request.method == "POST":
        log_audit(request.user, "LOGOUT", "User", request.user.id, "User signed out")
        logout(request)
        messages.info(request, "You have been logged out safely.")
        return redirect("login")
    return render(request, "hr/logout_confirm.html")


@login_required
def change_password_view(request):
    if request.method == "POST":
        form = PasswordChangeForm(request.user, request.POST)
        if form.is_valid():
            user = form.save()
            update_session_auth_hash(request, user)
            log_audit(request.user, "PASSWORD_CHANGE", "User", user.id, "User changed own password")
            messages.success(request, "Your password has been updated.")
            return redirect("dashboard")
    else:
        form = PasswordChangeForm(request.user)
    return render(request, "hr/change_password.html", {"form": form})


@admin_required
def settings_and_users_view(request):
    sys_settings = SystemSetting.get_solo()
    create_form = UserCreateForm()
    settings_form = SystemSettingForm(instance=sys_settings)

    if request.method == "POST":
        action = request.POST.get("action")
        if action == "save_settings":
            settings_form = SystemSettingForm(request.POST, instance=sys_settings)
            if settings_form.is_valid():
                settings_form.save()
                log_audit(request.user, "UPDATE", "SystemSetting", sys_settings.id, "Updated system settings")
                messages.success(request, "System settings updated.")
                return redirect("settings")
        elif action == "create_user":
            create_form = UserCreateForm(request.POST)
            if create_form.is_valid():
                email = create_form.cleaned_data["email"]
                full_name = create_form.cleaned_data["full_name"].strip()
                parts = full_name.split(" ", 1)
                role = create_form.cleaned_data["role"]
                new_user = User.objects.create_user(
                    username=email,
                    email=email,
                    password=create_form.cleaned_data["password"],
                    first_name=parts[0],
                    last_name=parts[1] if len(parts) > 1 else "",
                    is_staff=(role == UserProfile.ROLE_ADMIN),
                )
                UserProfile.objects.create(
                    user=new_user,
                    role=role,
                    can_view_resigned=(role == UserProfile.ROLE_ADMIN),
                    can_view_documents=(role == UserProfile.ROLE_ADMIN),
                )
                log_audit(request.user, "CREATE", "User", new_user.id, f"Created {role} user {email}")
                messages.success(request, f"User account for {email} created.")
                return redirect("settings")

    users_list = User.objects.select_related("hr_profile").order_by("email")
    for u in users_list:
        get_user_profile(u)
    recent_logs = AuditLog.objects.all()[:40]

    return render(
        request,
        "hr/settings.html",
        {
            "settings_form": settings_form,
            "create_form": create_form,
            "users_list": users_list,
            "recent_logs": recent_logs,
        },
    )


@admin_required
def edit_user_permissions_view(request, user_id: int):
    target_user = get_object_or_404(User, pk=user_id)
    profile = get_user_profile(target_user)
    if request.method == "POST":
        form = UserPermissionForm(request.POST, instance=profile)
        if form.is_valid():
            prof = form.save()
            is_active = form.cleaned_data.get("is_active", True)
            if target_user == request.user and not is_active:
                messages.error(request, "You cannot deactivate your own active Admin account.")
            else:
                target_user.is_active = is_active
                target_user.is_staff = prof.role == UserProfile.ROLE_ADMIN
                target_user.save(update_fields=["is_active", "is_staff"])
                log_audit(
                    request.user,
                    "PERMISSION_CHANGE",
                    "UserProfile",
                    prof.id,
                    f"Updated permissions/role ({prof.role}) for {target_user.email}",
                )
                messages.success(request, f"Permissions updated for {target_user.email}.")
                return redirect("settings")
    else:
        form = UserPermissionForm(instance=profile, initial={"is_active": target_user.is_active})

    return render(
        request,
        "hr/user_permissions.html",
        {"target_user": target_user, "form": form},
    )
