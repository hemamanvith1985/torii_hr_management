from django.contrib import messages
from django.db.models import Q
from django.shortcuts import get_object_or_404, redirect, render
from django.utils.http import url_has_allowed_host_and_scheme
from hr.models import RecycleBinItem
from hr.permissions import admin_required
from hr.services.recycle_bin import (
    check_permanent_delete_dependencies,
    permanently_delete_recycle_bin_item,
    restore_recycle_bin_item,
)


def _safe_next_url(request, fallback: str = "recycle_bin") -> str:
    nxt = (request.POST.get("next") or request.GET.get("next") or "").strip()
    if nxt and url_has_allowed_host_and_scheme(nxt, allowed_hosts={request.get_host()}):
        return nxt
    return fallback


@admin_required
def recycle_bin_view(request):
    module_filter = (request.GET.get("module") or "").strip()
    search = (request.GET.get("q") or "").strip()
    show_filter = (request.GET.get("show") or "deleted").strip()

    qs = RecycleBinItem.objects.all()
    if show_filter == "restored":
        qs = qs.filter(is_restored=True)
    elif show_filter == "purged":
        qs = qs.filter(is_permanently_deleted=True)
    else:
        show_filter = "deleted"
        qs = qs.filter(is_restored=False, is_permanently_deleted=False)

    if module_filter:
        qs = qs.filter(module_key=module_filter)
    if search:
        qs = qs.filter(
            Q(display_title__icontains=search)
            | Q(details_summary__icontains=search)
            | Q(username_snapshot__icontains=search)
            | Q(model_name__icontains=search)
        )

    items = list(qs[:200])
    for it in items:
        it.blockers = (
            check_permanent_delete_dependencies(it)
            if not it.is_restored and not it.is_permanently_deleted
            else []
        )

    active_total = RecycleBinItem.objects.filter(is_restored=False, is_permanently_deleted=False).count()
    restored_total = RecycleBinItem.objects.filter(is_restored=True).count()
    purged_total = RecycleBinItem.objects.filter(is_permanently_deleted=True).count()

    return render(
        request,
        "hr/recycle_bin.html",
        {
            "items": items,
            "module_choices": RecycleBinItem.MODULE_CHOICES,
            "module_filter": module_filter,
            "search_query": search,
            "show_filter": show_filter,
            "active_total": active_total,
            "restored_total": restored_total,
            "purged_total": purged_total,
        },
    )


@admin_required
def recycle_bin_restore_view(request, item_id: int):
    item = get_object_or_404(RecycleBinItem, pk=item_id)
    if request.method == "POST":
        ok, msg = restore_recycle_bin_item(item, actor=request.user)
        if ok:
            messages.success(request, msg)
        else:
            messages.error(request, msg)
    nxt = _safe_next_url(request, fallback="recycle_bin")
    return redirect(nxt)


@admin_required
def recycle_bin_permanent_delete_view(request, item_id: int):
    item = get_object_or_404(RecycleBinItem, pk=item_id)
    if request.method == "POST":
        ok, msg = permanently_delete_recycle_bin_item(item, actor=request.user)
        if ok:
            messages.success(request, msg)
        else:
            messages.error(request, msg)
    nxt = _safe_next_url(request, fallback="recycle_bin")
    return redirect(nxt)
