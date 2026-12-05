"""Hide phone-shaped contact details in public text without changing stored data.

Apply this at public response boundaries, before shortening text for cards. Private
owner editors, accepted-deal contacts and accounting documents keep their originals.
This deliberately does not infer contact permission from being logged in.
"""
from datetime import date
import re
import unicodedata

PHONE_REDACTION = '•••'
_SEPARATORS = r'[\s()./:_\-\u2010-\u2015\u200b-\u200d\u2060\ufeff]*'
_PHONE = re.compile(r'(?<!\d)(?:\+' + _SEPARATORS + r')?\d(?:' + _SEPARATORS + r'\d){6,}\)?(?!\d)')
_DATE = re.compile(r'(?<!\d)(?:((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2}))(?!\d)')
_COORDINATES = re.compile(r'(?<![\d.])([+-]?\d{1,2}\.\d{3,8})\s*[,;]\s*([+-]?\d{1,3}\.\d{3,8})(?![\d.])')
_REFERENCE = re.compile(r'\bCH-20\d{2}-\d{4}\b')
_CONTAINER = re.compile(r'\b[A-Z]{3}[UJZ]\d{7}\b')
_QUANTITY = re.compile(r'(?<!\d)\d{1,6}(?:[.,]\d{1,3})?\s*(?:кг|kg|კგ|тонн(?:а|ы)?|т|tons?|tonnes?|ტონა|км|km|კმ|GEL|USD|EUR|лари|₾|\$|€)(?!\w)', re.IGNORECASE)
_COMPLETE_GE_PHONE = re.compile(r'(?<!\d)(?:5\d{8}|\+?995\d{9}|00995\d{9})\s+$')
_CONTACT_CUE = re.compile(r'(?:тел(?:ефон)?|номер|phone|tel|mobile|whatsapp|viber|ტელ(?:ეფონი)?|ნომერი)\s*[.:：-]?\s*$', re.IGNORECASE)
_PUNCTUATION = str.maketrans({'＋': '+', '（': '(', '）': ')', '／': '/', '．': '.', '－': '-', '：': ':', '＿': '_',
                            "'": '-', '’': '-', '‘': '-', '`': '-', '"': '-'})


def _prior_digits(text, start):
    """Count the preceding connected numeric run without regex backtracking."""
    count = 0
    for index in range(start - 1, -1, -1):
        ch = text[index]
        if ch.isdecimal():
            count += 1
        elif not (ch.isspace() or ch in '()./:_-+\u2010\u2011\u2012\u2013\u2014\u2015'):
            break
    return count


def _contact_cue(text, start):
    return bool(_CONTACT_CUE.search(text[max(0, start - 40):start]))


def redact_public_phones(value: str | None) -> str | None:
    if not value:
        return value
    # One character in / one character out keeps offsets into the original text,
    # including full-width and Arabic-Indic decimal digits. Never rewrite names.
    projected = ''.join(str(unicodedata.decimal(ch)) if ch.isdecimal()
                        else ' ' if unicodedata.category(ch) in ('Cf', 'Mn', 'Me')
                        else ch.translate(_PUNCTUATION) for ch in value)
    scan = list(projected)
    def protect(match):
        scan[match.start():match.end()] = 'x' * (match.end() - match.start())
    for pattern in (_REFERENCE, _CONTAINER):
        for match in pattern.finditer(projected):
            if not _contact_cue(projected, match.start()):
                protect(match)
    for match in _DATE.finditer(projected):
        if _contact_cue(projected, match.start()):
            continue
        prior = _prior_digits(scan, match.start())
        if prior and (prior < 7 or not projected[match.start() - 1].isspace()):
            continue
        a, b, c, d, e, f = match.groups()
        year, month, day = (a, b, c) if a else (f, e, d)
        try:
            date(int(year), int(month), int(day))
        except ValueError:
            continue
        protect(match)
    for match in _COORDINATES.finditer(projected):
        prior = _prior_digits(projected, match.start())
        if _contact_cue(projected, match.start()) or 0 < prior < 7:
            continue
        if -90 <= float(match[1]) <= 90 and -180 <= float(match[2]) <= 180:
            protect(match)
    for match in _QUANTITY.finditer(projected):
        prior = _prior_digits(projected, match.start())
        complete_phone = _COMPLETE_GE_PHONE.search(projected[:match.start()]) if prior else None
        complete_digits = sum(ch.isdecimal() for ch in complete_phone.group()) if complete_phone else 0
        # An arbitrary 7-digit prefix can be only the beginning of a formatted
        # phone. Do not expose its trailing group merely because it ends in kg.
        if not _contact_cue(projected, match.start()) and (not prior or prior == complete_digits):
            protect(match)
    scan = ''.join(scan)
    spans = []
    for match in _PHONE.finditer(scan):
        start, end = match.span()
        # Start the regex at a digit/plus so a long run of opening parentheses is
        # linear to scan. Include a nearby opening bracket only after a match.
        if start and projected[start - 1] == '(':
            start -= 1
        spans.append((start, end))
    if not spans:
        return value
    parts, cursor = [], 0
    for start, end in spans:
        parts.extend((value[cursor:start], PHONE_REDACTION))
        cursor = end
    parts.append(value[cursor:])
    return ''.join(parts)
