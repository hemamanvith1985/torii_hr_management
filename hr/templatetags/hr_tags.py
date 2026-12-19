from datetime import date, datetime
from django import template
from hr.permissions import mask_sensitive_text

register = template.Library()


@register.filter
def fmt_date(value):
    """Display dates strictly as: 17 December 2026."""
    if not value:
        return "—"
    if isinstance(value, datetime):
        value = value.date()
    if isinstance(value, date):
        return f"{value.day} {value.strftime('%B %Y')}"
    return str(value)


@register.filter
def mask_sensitive(value, visible_tail=4):
    return mask_sensitive_text(value, int(visible_tail))


@register.simple_tag
def has_module(profile, module_key):
    if not profile:
        return False
    return profile.has_module_access(module_key)


@register.filter
def dict_get(mapping, key):
    if not isinstance(mapping, dict):
        return ""
    return mapping.get(str(key), "")

