const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { Printer } = require('escpos-usb');
const usb = require('usb');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.text({ type: 'text/plain' }));

let printer = null;

// Initialize printer connection
function initPrinter() {
  try {
    // Find USB printer (you may need to adjust vendor/product IDs)
    // Common thermal printer vendor IDs: 0x04f9 (Brother), 0x04e8 (Samsung), 0x20d1 (Xprinter)
    const devices = usb.getDeviceList();
    
    console.log('Scanning for USB printers...');
    console.log(`Found ${devices.length} USB devices`);
    
    // Try to find a printer device
    // You can specify vendor/product IDs in config.json
    const config = require('./config.json');
    
    if (config.printer.vendorId && config.printer.productId) {
      const printerDevice = usb.findByIds(
        parseInt(config.printer.vendorId, 16),
        parseInt(config.printer.productId, 16)
      );
      
      if (printerDevice) {
        printer = new Printer(printerDevice);
        console.log('✓ Printer connected successfully');
        return true;
      }
    }
    
    // Auto-detect: try common thermal printer patterns
    for (const device of devices) {
      const desc = device.deviceDescriptor;
      // Common thermal printer vendor IDs
      const thermalPrinterVendors = ['04f9', '04e8', '20d1', '0483', '1504'];
      
      if (thermalPrinterVendors.includes(desc.idVendor.toString(16).padStart(4, '0'))) {
        try {
          printer = new Printer(device);
          console.log(`✓ Auto-detected printer: Vendor ${desc.idVendor.toString(16)}, Product ${desc.idProduct.toString(16)}`);
          return true;
        } catch (err) {
          console.log(`Failed to connect to device ${desc.idVendor.toString(16)}: ${err.message}`);
        }
      }
    }
    
    console.log('⚠ No printer found. Please check config.json and ensure printer is connected.');
    return false;
  } catch (error) {
    console.error('Error initializing printer:', error.message);
    return false;
  }
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    printer: printer ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString()
  });
});

// Print raw ESC/POS commands
app.post('/print/raw', async (req, res) => {
  if (!printer) {
    return res.status(503).json({ error: 'Printer not connected' });
  }

  try {
    const data = req.body;
    let buffer;
    
    if (typeof data === 'string') {
      // If hex string, convert to buffer
      if (data.startsWith('0x') || /^[0-9A-Fa-f\s]+$/.test(data.replace(/\s/g, ''))) {
        buffer = Buffer.from(data.replace(/\s/g, '').replace(/0x/g, ''), 'hex');
      } else {
        buffer = Buffer.from(data);
      }
    } else if (Buffer.isBuffer(data)) {
      buffer = data;
    } else {
      buffer = Buffer.from(JSON.stringify(data));
    }

    await printer.raw(buffer);
    res.json({ success: true, message: 'Print job sent' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print text
app.post('/print/text', async (req, res) => {
  if (!printer) {
    return res.status(503).json({ error: 'Printer not connected' });
  }

  try {
    const { text, encoding = 'utf8' } = req.body;
    
    if (!text) {
      return res.status(400).json({ error: 'Text is required' });
    }

    await printer.text(text, encoding);
    await printer.cut();
    
    res.json({ success: true, message: 'Text printed' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print formatted receipt
app.post('/print/receipt', async (req, res) => {
  if (!printer) {
    return res.status(503).json({ error: 'Printer not connected' });
  }

  try {
    const { 
      header = '',
      items = [],
      footer = '',
      cut = true,
      openCashDrawer = false
    } = req.body;

    // Set encoding and alignment
    await printer.encode('utf8');
    await printer.align('ct');

    // Print header
    if (header) {
      await printer.size(2, 1);
      await printer.text(header);
      await printer.size(1, 1);
      await printer.text('\n');
    }

    // Print items
    await printer.align('lt');
    for (const item of items) {
      const name = item.name || '';
      const qty = item.qty || '';
      const price = item.price || '';
      const total = item.total || '';
      
      // Format: Name (left) | Qty Price Total (right)
      const leftPart = name.padEnd(20);
      const rightPart = `${qty} x ${price} = ${total}`.padStart(20);
      await printer.text(leftPart + rightPart + '\n');
    }

    // Print footer
    if (footer) {
      await printer.align('ct');
      await printer.text('\n' + footer + '\n');
    }

    // Open cash drawer if requested
    if (openCashDrawer) {
      await printer.cashdraw(2);
    }

    // Cut paper
    if (cut) {
      await printer.cut();
    }

    res.json({ success: true, message: 'Receipt printed' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// List USB devices (for debugging)
app.get('/devices', (req, res) => {
  try {
    const devices = usb.getDeviceList();
    const deviceList = devices.map(device => {
      const desc = device.deviceDescriptor;
      return {
        vendorId: '0x' + desc.idVendor.toString(16).padStart(4, '0'),
        productId: '0x' + desc.idProduct.toString(16).padStart(4, '0'),
        manufacturer: desc.iManufacturer,
        product: desc.iProduct,
        serialNumber: desc.iSerialNumber
      };
    });
    
    res.json({ devices: deviceList });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Start server
app.listen(PORT, () => {
  console.log(`\n🚀 Print Server running on http://0.0.0.0:${PORT}`);
  console.log(`📡 Accessible from network at http://<your-ip>:${PORT}\n`);
  
  // Initialize printer
  initPrinter();
  
  console.log('\nAvailable endpoints:');
  console.log(`  GET  /health          - Check server and printer status`);
  console.log(`  GET  /devices         - List USB devices`);
  console.log(`  POST /print/raw       - Print raw ESC/POS commands`);
  console.log(`  POST /print/text       - Print plain text`);
  console.log(`  POST /print/receipt    - Print formatted receipt\n`);
});

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  if (printer) {
    printer.close();
  }
  process.exit(0);
});
