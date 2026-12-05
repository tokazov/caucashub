"""Mask public route display text without altering saved routing identities."""
from copy import deepcopy

from app.services.public_text import redact_public_phones


def _text_tree(value):
    if isinstance(value, str):
        return redact_public_phones(value)
    if isinstance(value, list):
        return [_text_tree(item) for item in value]
    if isinstance(value, dict):
        return {key: _text_tree(item) for key, item in value.items()}
    return value


def redact_public_route_metadata(metadata):
    """Copy and redact display fields only; coordinates, keys and IDs survive."""
    result = deepcopy(metadata)
    for side in ('from', 'to'):
        aliases = side + '_city_aliases'
        if aliases in result:
            result[aliases] = _text_tree(result[aliases])
        location = result.get(side + '_location')
        if not isinstance(location, dict):
            continue
        for field in ('label', 'address', 'name_ru', 'name_ge', 'name_en', 'aliases'):
            if field in location:
                location[field] = _text_tree(location[field])
        localized = location.get('localized')
        if isinstance(localized, dict):
            for text in localized.values():
                if isinstance(text, dict):
                    for field in ('label', 'address'):
                        if field in text:
                            text[field] = _text_tree(text[field])
        context = location.get('context')
        if isinstance(context, dict) and 'names' in context:
            context['names'] = _text_tree(context['names'])
    return result
