"""Private snapshot copy, with honest draft/confirmation status and UTC events."""
import io
from datetime import datetime
from zoneinfo import ZoneInfo
from app.pdf_utils import _get_canvas


def generate_order_pdf(order, lang):
    from reportlab.pdfbase import pdfmetrics
    canvas, size, colors, font = _get_canvas()
    output = io.BytesIO()
    pdf = canvas.Canvas(output, pagesize=size, invariant=1)
    width, height = size
    y = height - 45
    ge = lang == 'ge'
    title = 'გადაზიდვის პირობები' if ge else 'Условия перевозки'
    statuses = {'draft': ('ПРОЕКТ — не подтверждён', 'პროექტი — დაუდასტურებელი'),
                'partially_confirmed': ('Подтверждено одной стороной', 'დადასტურებულია ერთი მხარის მიერ'),
                'confirmed': ('Подтверждено обеими сторонами', 'დადასტურებულია ორივე მხარის მიერ')}

    def footer():
        pdf.setFont(font, 7)
        pdf.setFillColor(colors.grey)
        pdf.drawString(40, 25, 'CaucasHub.ge | ' + str(pdf.getPageNumber()))
        pdf.setFillColor(colors.black)

    def draw(value, *, heading=False):
        nonlocal y
        value = str(value if value is not None else '—')
        point_size = 12 if heading else 9
        supported = {name: pdfmetrics.getFont(name).face.charToGlyph for name in (font, 'GeorgianFont')}
        printable = [char for char in value if char not in '\n\r\t']
        preferred = next((name for name in (font, 'GeorgianFont') if all(ord(char) in supported[name] for char in printable)), None)
        def face(char):
            if preferred:
                return preferred
            if ord(char) in supported[font]:
                return font
            if ord(char) in supported['GeorgianFont']:
                return 'GeorgianFont'
            raise ValueError('Unsupported document glyph')
        def runs(text):
            result = []
            for char in text:
                selected = result[-1][0] if char.isspace() and result else face(char)
                if result and result[-1][0] == selected:
                    result[-1][1] += char
                else:
                    result.append([selected, char])
            return result
        def line_width(text):
            return sum(pdfmetrics.stringWidth(text, selected, point_size) for selected, text in runs(text))
        lines = []
        for paragraph in value.splitlines() or ['']:
            line = ''
            for word in paragraph.split():
                candidate = line + ' ' + word if line else word
                if line_width(candidate) <= width - 80:
                    line = candidate
                    continue
                if line:
                    lines.append(line)
                    line = ''
                for char in word:
                    if line and line_width(line + char) > width - 80:
                        lines.append(line)
                        line = ''
                    line += char
            lines.append(line)
        for line in lines:
            if y < 60:
                footer()
                pdf.showPage()
                y = height - 45
            x = 40
            # Keep contiguous text in a single PDF text run. Drawing one BT/ET
            # object per character makes searchable/extractable text illegible.
            for selected, text in runs(line):
                pdf.setFont(selected, point_size)
                pdf.drawString(x, y, text)
                x += pdfmetrics.stringWidth(text, selected, point_size)
            y -= 17 if heading else 13
        y -= 6

    payload = order['payload']
    draw(title, heading=True)
    draw(f"#{payload['deal_id']} / v{order['version']} | {statuses[order['status']][1 if ge else 0]}")
    draw(('შექმნილია: ' if ge else 'Создано: ') + order['created_at'])
    draw('SHA-256: ' + order['sha256'])
    for role, label in (('shipper', 'დამტვირთველი' if ge else 'Грузовладелец'),
                        ('carrier', 'გადამზიდველი' if ge else 'Перевозчик')):
        party = payload['parties'][role]
        draw(label, heading=True)
        draw(party['legal_name_ka'])
        draw(('საიდენტიფიკაციო კოდი: ' if ge else 'Идентификационный код: ') + str(party['inn'] or '—'))
    draw('მარშრუტი' if ge else 'Маршрут', heading=True)
    draw(payload['route']['labels'][lang]['from'] + ' → ' + payload['route']['labels'][lang]['to'])
    draw(payload['cargo']['description'])
    draw(str(payload['cargo']['weight_kg']) + (' კგ' if ge else ' кг'))
    from app.services.dictionaries import TRUCK_TYPES
    body = next((item['label_ge' if ge else 'label_ru'] for item in TRUCK_TYPES
                 if item['id'] == payload['cargo']['truck_type']), payload['cargo']['truck_type'])
    draw(('ძარის ტიპი: ' if ge else 'Тип кузова: ') + str(body))
    if payload['cargo'].get('volume_m3') is not None:
        draw(('მოცულობა: ' if ge else 'Объём: ') + str(payload['cargo']['volume_m3']) + ' m³')
    labels = {
        'load_date': ('Плановая загрузка, с', 'დაგეგმილი დატვირთვა, დან'),
        'load_date_end': ('Плановая загрузка, по', 'დაგეგმილი დატვირთვა, მდე'),
        'available_from': ('Доступность транспорта, с', 'ტრანსპორტის ხელმისაწვდომობა, დან'),
        'available_to': ('Доступность транспорта, по', 'ტრანსპორტის ხელმისაწვდომობა, მდე')}
    for field, value in payload['schedule'].items():
        if value:
            day = datetime.fromisoformat(value).astimezone(ZoneInfo('Asia/Tbilisi')).strftime('%d.%m.%Y')
            draw(labels[field][1 if ge else 0] + ': ' + day + (' (საქართველო)' if ge else ' (Грузия)'))
    money = payload['financial']
    draw(str(money['agreed_price']) + ' ' + money['currency'], heading=True)
    draw(money['payment_conditions'])
    draw('დადასტურებები' if ge else 'Подтверждения', heading=True)
    for role in ('shipper', 'carrier'):
        confirmation = next((row for row in order['confirmations'] if row['role'] == role), None)
        draw(payload['parties'][role]['legal_name_ka'] + ': ' + (
             confirmation['confirmed_at'] if confirmation else ('არ არის დადასტურებული' if ge else 'не подтверждено')))
    draw('ეს ჩანაწერი არ არის კვალიფიციური ელექტრონული ხელმოწერა ან შემოსავლების სამსახურში წარდგენის დასტური.'
         if ge else 'Это запись подтверждений в аккаунтах, не квалифицированная электронная подпись и не подтверждение подачи в налоговую.')
    draw('არ ცვლის სავალდებულო სასაქონლო ზედნადებს ან CMR-ს.'
         if ge else 'Не заменяет обязательную товарную/транспортную накладную или CMR.')
    operator = payload['legal']['operator']
    draw('პლატფორმის ოპერატორი' if ge else 'Оператор платформы', heading=True)
    for key in ('legal_name_ka' if ge else 'legal_name_ru', 'identification_code',
                'address_ka' if ge else 'address_ru', 'contact_email', 'contact_phone'):
        draw(operator.get(key) or '—')
    if payload['legal'].get('effective_at'):
        draw(('ძალაშია: ' if ge else 'Действует с: ') + payload['legal']['effective_at'])
    model = payload['legal']['payment_model'].get('description', {})
    if model.get(lang):
        draw(model[lang])
    for document in payload['legal']['documents']:
        draw(document['title'][lang] + ' / ' + document['version'], heading=True)
        draw('SHA-256: ' + document['sha256'])
        draw(document['body'][lang])
    footer()
    pdf.save()
    return output.getvalue()
