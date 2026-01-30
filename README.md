# USB Thermal Printer Network Server

Network print server that makes your USB thermal receipt printer accessible via IP network for POS systems.

## Features

- 🌐 HTTP API for network access
- 🔌 USB printer auto-detection
- 📄 Support for raw ESC/POS commands, text, and formatted receipts
- 💰 Cash drawer support
- 🔍 USB device discovery endpoint

## Installation

1. Install dependencies:
```bash
npm install
```

2. Connect your USB thermal printer

3. Find your printer's vendor/product IDs (optional):
```bash
npm start
# Then visit http://localhost:3000/devices to see all USB devices
```

4. Update `config.json` with your printer's IDs (optional - auto-detection works for most printers)

## Usage

### Option 1: ESC/POS Server (server-escpos.js) ⭐ **RECOMMENDED**
Sends raw ESC/POS commands directly to thermal printer. Works best for thermal receipt printers.

```bash
npm run start:escpos
```

**Important**: First, add your USB printer in System Preferences → Printers & Scanners, then use this server.

### Option 2: Direct USB Access (server.js)
Direct USB communication using escpos-usb library. Requires USB permissions.

```bash
npm start
```

### Option 3: macOS System Print (server-macos.js)
Uses macOS built-in printing system. May convert to PostScript (not ideal for thermal printers).

```bash
npm run start:macos
```

The server will run on `http://0.0.0.0:3000` and be accessible from your local network.

## Auto-Start on Boot (macOS)

### Option 1: LaunchAgent (Recommended)
Automatically starts the server when your Mac boots:

```bash
./install.sh
```

This creates a LaunchAgent that will:
- Start the server automatically on boot
- Restart the server if it crashes
- Log output to `logs/server.log`

**Service management:**
```bash
# Start service
launchctl start com.printer.server

# Stop service
launchctl stop com.printer.server

# Restart service
launchctl unload ~/Library/LaunchAgents/com.printer.server.plist
launchctl load ~/Library/LaunchAgents/com.printer.server.plist

# Check status
launchctl list | grep printer

# View logs
tail -f logs/server.log
```

**Uninstall:**
```bash
./uninstall.sh
```

### Option 2: PM2
For advanced process management:

```bash
# Install PM2 globally
npm install -g pm2

# Start with PM2
pm2 start pm2.config.js

# Auto-start on boot
pm2 startup
pm2 save

# Other PM2 commands
pm2 status
pm2 logs
pm2 restart printer-server
pm2 stop printer-server
```

### Find your IP address:
```bash
# macOS/Linux
ifconfig | grep "inet " | grep -v 127.0.0.1

# Or
ipconfig getifaddr en0  # macOS WiFi
ipconfig getifaddr en1  # macOS Ethernet
```

### API Endpoints

#### 1. Health Check
```bash
GET http://your-ip:3000/health
```

#### 2. List USB Devices
```bash
GET http://your-ip:3000/devices
```

#### 3. Print Plain Text
```bash
POST http://your-ip:3000/print/text
Content-Type: application/json

{
  "text": "Hello World!\nThis is a test print.",
  "encoding": "utf8"
}
```

#### 4. Print Formatted Receipt
```bash
POST http://your-ip:3000/print/receipt
Content-Type: application/json

{
  "header": "MY STORE",
  "items": [
    { "name": "Item 1", "qty": "2", "price": "$10.00", "total": "$20.00" },
    { "name": "Item 2", "qty": "1", "price": "$5.00", "total": "$5.00" }
  ],
  "footer": "Thank you!",
  "cut": true,
  "openCashDrawer": false
}
```

#### 5. Print Raw ESC/POS Commands
```bash
POST http://your-ip:3000/print/raw
Content-Type: application/json

"1B 40 1B 61 01 Hello World 0A 1D 56 42 00"
# Or as hex string without spaces
```

## POS Integration Examples

Ready-to-use client examples are available in the `examples/` directory:

### JavaScript/Node.js
See `examples/javascript-client.js` for a complete client class:

```javascript
const PrinterClient = require('./examples/javascript-client');

const client = new PrinterClient('http://192.168.1.110:3000', 'Printer_USB_Printer_Port');

// Print receipt
await client.printReceipt({
  header: 'МОЙ МАГАЗИН',
  items: [
    { name: 'Товар 1', qty: '2', price: '100₽', total: '200₽' },
    { name: 'Товар 2', qty: '1', price: '50₽', total: '50₽' }
  ],
  footer: 'Спасибо за покупку!',
  cut: true
});
```

### Python
See `examples/python-client.py` for a complete client class:

```python
from examples.python_client import PrinterClient

client = PrinterClient('http://192.168.1.110:3000', 'Printer_USB_Printer_Port')

# Print receipt
client.print_receipt(
    header='МОЙ МАГАЗИН',
    items=[
        {'name': 'Товар 1', 'qty': '2', 'price': '100₽', 'total': '200₽'},
        {'name': 'Товар 2', 'qty': '1', 'price': '50₽', 'total': '50₽'}
    ],
    footer='Спасибо за покупку!',
    cut=True
)
```

### React/Web
See `examples/react-example.jsx` for React integration.

### cURL
See `examples/curl-examples.sh` for ready-to-use cURL commands:

```bash
./examples/curl-examples.sh
```

Or manually:
```bash
curl -X POST http://192.168.1.110:3000/print/receipt \
  -H "Content-Type: application/json" \
  -d '{
    "header": "MY STORE",
    "items": [
      {"name": "Product 1", "qty": "1", "price": "$10.00", "total": "$10.00"}
    ],
    "footer": "Thank you!",
    "printer": "Printer_USB_Printer_Port",
    "cut": true
  }'
```

## Troubleshooting

### Printer not detected
1. Check USB connection
2. Visit `/devices` endpoint to see all USB devices
3. Find your printer's vendor/product IDs
4. Update `config.json` with the IDs

### Permission errors (macOS/Linux)
You may need to run with sudo or add your user to the printer group:
```bash
# macOS - may need to grant Terminal/iTerm full disk access
# Linux
sudo usermod -a -G lpadmin $USER
```

### Firewall
Make sure port 3000 (or your configured port) is open:
```bash
# macOS
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add /usr/local/bin/node
```

## Security Notes

⚠️ **Important**: This server has no authentication by default. For production use:
- Add authentication (API keys, JWT, etc.)
- Use HTTPS
- Restrict network access (firewall rules)
- Run behind a reverse proxy (nginx, etc.)

## License

MIT
