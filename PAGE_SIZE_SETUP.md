# Настройка размера страницы 58mm для термопринтера

## Автоматическая настройка

Запустите скрипт настройки:

```bash
cd "/Users/tomasslakotko/Library/Mobile Documents/com~apple~CloudDocs/priner"
./setup-58mm.sh
```

Или укажите имя принтера:

```bash
./setup-58mm.sh Printer_USB_Printer_Port
```

## Ручная настройка через macOS

### Вариант 1: System Preferences

1. Откройте **System Preferences → Printers & Scanners**
2. Выберите ваш термопринтер
3. Нажмите **"Options & Supplies"**
4. Перейдите на вкладку **"Driver"**
5. Найдите настройку **"Paper Size"** или **"Media Size"**
6. Выберите **"Custom"** или **"Manage Custom Sizes..."**
7. Установите:
   - **Width**: 58 mm (или 2.28 inches)
   - **Height**: 0 (неограниченная длина для чеков)

### Вариант 2: Через терминал (CUPS)

```bash
# Узнайте имя принтера
lpstat -p

# Установите размер страницы 58mm
lpoptions -d "Printer_USB_Printer_Port" -o PageSize=Custom.58x0mm

# Или в дюймах (58mm = 2.28 inches)
lpoptions -d "Printer_USB_Printer_Port" -o PageSize=Custom.2.28x0in

# Проверьте настройки
lpoptions -d "Printer_USB_Printer_Port" | grep PageSize
```

## Проверка работы

```bash
# Тестовая печать
echo "Test 58mm print" | lp -d "Printer_USB_Printer_Port"

# Или через наш сервер
curl -X POST http://localhost:3000/print/text \
  -H "Content-Type: application/json" \
  -d '{"text":"Test 58mm receipt\n","printer":"Printer_USB_Printer_Port"}'
```

## Размеры для разных термопринтеров

- **58mm** (стандартный): 58mm × неограниченная длина
- **80mm** (широкий): 80mm × неограниченная длина
- **112mm** (очень широкий): 112mm × неограниченная длина

## Важно

- Наш сервер `server-escpos.js` автоматически использует размер 58mm при печати
- Если принтер не поддерживает кастомный размер, используется стандартный режим
- ESC/POS команды работают независимо от размера страницы в CUPS

## Устранение проблем

### Размер не применяется

1. Проверьте, что принтер поддерживает кастомные размеры:
   ```bash
   lpoptions -d "Printer_USB_Printer_Port" -l | grep PageSize
   ```

2. Попробуйте использовать дюймы вместо миллиметров:
   ```bash
   lpoptions -d "Printer_USB_Printer_Port" -o PageSize=Custom.2.28x0in
   ```

3. Если не работает, используйте стандартный размер - ESC/POS команды все равно будут работать правильно

### Текст обрезается

- Убедитесь, что в ESC/POS командах используется правильная ширина (32 символа для 58mm)
- Проверьте настройки шрифта в коде печати
