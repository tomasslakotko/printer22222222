# Быстрый старт

## 1. Установка автозапуска (рекомендуется)

```bash
./install.sh
```

Сервер будет автоматически запускаться при загрузке Mac.

## 2. Ручной запуск

```bash
npm run start:escpos
```

## 3. Проверка работы

```bash
# Проверка статуса
curl http://localhost:3000/health

# Тестовая печать
curl -X POST http://localhost:3000/print/text \
  -H "Content-Type: application/json" \
  -d '{"text":"Test\n","printer":"Printer_USB_Printer_Port"}'
```

## 4. Использование в POS системе

### JavaScript
```javascript
const client = require('./examples/javascript-client');
const printer = new client('http://192.168.1.110:3000', 'Printer_USB_Printer_Port');

printer.printReceipt({
  header: 'МОЙ МАГАЗИН',
  items: [
    { name: 'Товар', qty: '1', price: '100₽', total: '100₽' }
  ],
  footer: 'Спасибо!',
  cut: true
});
```

### Python
```python
from examples.python_client import PrinterClient

printer = PrinterClient('http://192.168.1.110:3000', 'Printer_USB_Printer_Port')
printer.print_receipt(
    header='МОЙ МАГАЗИН',
    items=[{'name': 'Товар', 'qty': '1', 'price': '100₽', 'total': '100₽'}],
    footer='Спасибо!'
)
```

## 5. Управление сервисом

```bash
# Статус
launchctl list | grep printer

# Логи
tail -f logs/server.log

# Перезапуск
launchctl unload ~/Library/LaunchAgents/com.printer.server.plist
launchctl load ~/Library/LaunchAgents/com.printer.server.plist
```

## Важно

- Убедитесь, что принтер добавлен в System Preferences → Printers & Scanners
- IP адрес сервера: `http://192.168.1.110:3000` (может отличаться)
- Имя принтера: `Printer_USB_Printer_Port` (проверьте через `/printers` endpoint)
