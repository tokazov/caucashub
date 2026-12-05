"""Public text phone protection, including formats used in Georgian listings."""
import pytest

from app.services.public_text import PHONE_REDACTION, redact_public_phones


@pytest.mark.parametrize('phone', [
    '599123456', '599 12 34 56', '599-12-34-56', '(599) 12 34 56',
    '+995599123456', '+995 (599) 12-34-56', '995 599 123 456',
    '00995 599 123456', '0599123456', '032 212 34 56',
    '+7 (999) 123-45-67', '8 (999) 123-45-67', '+90 532 123 45 67',
    '+374 91 123456', '+994 50 123 45 67', '+1 (202) 555-0123',
    '599/12/34/56', '599.12.34.56', '5 9 9 1 2 3 4 5 6',
    '599\u00a012\u202f34\u200956', '599\u200b123\u200d456',
    '599\n123\n456', '599—12–34‑56', '５９９１２３４５６',
    '＋９９５（５９９）１２３４５６', '٥٩٩١٢٣٤٥٦', '1234567',
    '+995\u200e599\u200e123\u200e456', '599\u200f12\u200f34\u200f56',
    '599\u00ad123\u00ad456', '+995\u2066599\u2069123\u2069456',
    '5\ufe0f9\ufe0f9\ufe0f1\ufe0f2\ufe0f3\ufe0f4\ufe0f5\ufe0f6',
    "599'12'34'56", '599’12’34’56', '599:12:34:56', '599_12_34_56',
    '５９９：１２：３４：５６', '５９９＿１２＿３４＿５６',
])
def test_phone_variants_hidden_inside_public_text(phone):
    original = 'Контакт / ტელ: ' + phone + ' — готов к загрузке'
    result = redact_public_phones(original)
    assert result == 'Контакт / ტელ: ' + PHONE_REDACTION + ' — готов к загрузке'
    assert original.endswith(phone + ' — готов к загрузке')
    assert redact_public_phones(result) == result


@pytest.mark.parametrize('text', [
    None, '', 'Мебель / ავეჯი', '1500 кг, 12 паллет, 900 ₾, 2,5 т, 160 км',
    '07.12.2026', '2026-12-07', '07/12/2026', '07.12.2026 — 09.12.2026',
    'Погрузка 07.12.2026, доставка 09.12.2026',
    'Координаты 41.715137, 44.827096', 'GPS: -41.715137; +44.827096',
    'CH-2026-0036', 'Тбилиси, улица 9, дом 123',
    'Контейнер TGHU1234567', '2500 кг; 160 км; 900 GEL',
    '07.12.2026-09.12.2026', 'Погрузка 07.12.2026 12:30, 2500 кг',
])
def test_business_text_and_coordinates_unchanged(text):
    assert redact_public_phones(text) == text


def test_all_contacts_masked_before_card_truncation():
    value = 'Связь: +995599123456; второй 599 12 34 56; tel:+79991234567'
    assert redact_public_phones(value) == 'Связь: •••; второй •••; tel:•••'


def test_invalid_dates_and_out_of_range_coordinates_do_not_hide_a_phone_from_detector():
    assert redact_public_phones('99.99.2026') == PHONE_REDACTION
    assert redact_public_phones('599.123456, 44.827096').startswith(PHONE_REDACTION)


def test_adjacent_numeric_content_is_masked_as_a_whole_not_partially_exposed():
    assert redact_public_phones('599123456 577654321') == PHONE_REDACTION
    assert redact_public_phones('8-07-12-2026') == PHONE_REDACTION


def test_coordinate_exception_cannot_keep_a_phone_suffix_public():
    result = redact_public_phones('Тел: 599 12.3456, 44.827096')
    assert '599' not in result and '12.3456' not in result


@pytest.mark.parametrize('phone', ['7/12/3456', '7/12/2030', '2026-12-07'])
def test_explicit_phone_context_does_not_exempt_date_shaped_numbers(phone):
    assert redact_public_phones('Тел: ' + phone) == 'Тел: •••'


def test_dates_and_weights_next_to_phone_are_preserved():
    assert redact_public_phones('Тел:599123456 / 07.12.2026') == 'Тел:••• / 07.12.2026'
    assert redact_public_phones('599123456 2500 кг') == '••• 2500 кг'
    assert redact_public_phones('599 123 456 кг') == '••• кг'
    assert redact_public_phones('Тел: 5 07.12.2026') == 'Тел: •••'
    assert redact_public_phones('8 07-12-2026') == '•••'


def test_long_parentheses_without_digits_are_unchanged():
    assert redact_public_phones('(' * 10000) == '(' * 10000


@pytest.mark.parametrize('phone', ['599 12 34 56', '+1 (202) 555-0123', '+995 599 12 34 56', '599’12’34’56', '599_12_34_56', '599:12:34:56'])
def test_unit_suffix_cannot_expose_trailing_phone_group(phone):
    assert redact_public_phones('Тел: ' + phone + ' kg') == 'Тел: ••• kg'


@pytest.mark.parametrize('phone', ['5_07.12.2026', '5:07.12.2026'])
def test_extra_phone_separator_cannot_protect_date_shaped_suffix(phone):
    assert redact_public_phones(phone) == PHONE_REDACTION
