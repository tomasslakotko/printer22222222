const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs').promises;
const path = require('path');
const os = require('os');

const execAsync = promisify(exec);
const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.text({ type: 'text/plain' }));

// Temp directory for print jobs
const TEMP_DIR = path.join(os.tmpdir(), 'printer-server');

// ESC/POS commands
const ESC = '\x1B';
const GS = '\x1D';

// ESC/POS command helpers
const escpos = {
  // Initialize printer
  init: () => ESC + '@',
  
  // Text alignment
  alignLeft: () => ESC + 'a' + '\x00',
  alignCenter: () => ESC + 'a' + '\x01',
  alignRight: () => ESC + 'a' + '\x02',
  
  // Text size
  textNormal: () => ESC + '!' + '\x00',
  textDoubleHeight: () => ESC + '!' + '\x10',
  textDoubleWidth: () => ESC + '!' + '\x20',
  textDouble: () => ESC + '!' + '\x30',
  
  // Bold
  boldOn: () => ESC + 'E' + '\x01',
  boldOff: () => ESC + 'E' + '\x00',
  
  // Underline
  underlineOn: () => ESC + '-' + '\x01',
  underlineOff: () => ESC + '-' + '\x00',
  
  // Cut paper
  cut: () => GS + 'V' + '\x41' + '\x00',
  
  // Feed lines
  feed: (n = 1) => ESC + 'd' + String.fromCharCode(n),
  
  // Cash drawer
  openCashDrawer: () => ESC + 'p' + '\x00' + '\x19' + '\xFF',
  
  // Line feed
  lineFeed: () => '\n',
};

// Ensure temp directory exists
async function ensureTempDir() {
  try {
    await fs.mkdir(TEMP_DIR, { recursive: true });
  } catch (error) {
    console.error('Error creating temp directory:', error);
  }
}

// Get default printer name
async function getDefaultPrinter() {
  try {
    const { stdout } = await execAsync('lpstat -d');
    const match = stdout.match(/system default destination:\s*(.+)/i);
    return match ? match[1].trim() : null;
  } catch (error) {
    return null;
  }
}

// List available printers
async function listPrinters() {
  try {
    const { stdout } = await execAsync('lpstat -p');
    const printers = [];
    const lines = stdout.split('\n');
    
    for (const line of lines) {
      const match = line.match(/printer\s+(\S+)/i);
      if (match) {
        printers.push(match[1]);
      }
    }
    
    return printers;
  } catch (error) {
    return [];
  }
}

// Send raw ESC/POS data to printer
async function sendRawEscPos(data, printerName) {
  const printer = printerName || await getDefaultPrinter();
  if (!printer) {
    throw new Error('No printer available');
  }

  // Create temp file with raw ESC/POS data
  const tempFile = path.join(TEMP_DIR, `escpos-${Date.now()}.bin`);
  
  // Write as binary
  await fs.writeFile(tempFile, data, 'binary');

  // Send raw data using lp with -o raw option
  // This tells CUPS to send the file as-is without conversion
  const cmd = `lp -d "${printer}" -o raw "${tempFile}"`;
  
  try {
    await execAsync(cmd);
  } finally {
    // Clean up
    await fs.unlink(tempFile).catch(() => {});
  }
}

// Health check endpoint
app.get('/health', async (req, res) => {
  const defaultPrinter = await getDefaultPrinter();
  const printers = await listPrinters();
  
  res.json({
    status: 'ok',
    defaultPrinter: defaultPrinter || 'none',
    availablePrinters: printers,
    timestamp: new Date().toISOString()
  });
});

// Print text with ESC/POS
app.post('/print/text', async (req, res) => {
  try {
    const { text, printer: printerName } = req.body;
    
    if (!text) {
      return res.status(400).json({ error: 'Text is required' });
    }

    // Build ESC/POS command sequence
    let escposData = escpos.init(); // Initialize printer
    escposData += escpos.alignLeft(); // Left align
    escposData += escpos.textNormal(); // Normal text size
    escposData += text; // Add text
    escposData += escpos.feed(2); // Feed 2 lines
    escposData += escpos.cut(); // Cut paper

    await sendRawEscPos(escposData, printerName);
    
    res.json({ success: true, message: 'Text printed' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print formatted receipt
app.post('/print/receipt', async (req, res) => {
  try {
    const { 
      header = '',
      items = [],
      footer = '',
      cut = true,
      openCashDrawer = false,
      printer: printerName
    } = req.body;

    // Build ESC/POS command sequence
    let escposData = escpos.init(); // Initialize printer
    
    // Header (centered, double size)
    if (header) {
      escposData += escpos.alignCenter();
      escposData += escpos.textDouble();
      escposData += escpos.boldOn();
      escposData += header;
      escposData += escpos.boldOff();
      escposData += escpos.textNormal();
      escposData += escpos.feed(1);
      escposData += escpos.alignLeft();
      escposData += '-'.repeat(32); // Separator line
      escposData += escpos.feed(1);
    }

    // Items (left aligned)
    escposData += escpos.alignLeft();
    for (const item of items) {
      const name = (item.name || '').substring(0, 18).padEnd(18);
      const qty = item.qty || '';
      const price = item.price || '';
      const total = item.total || '';
      
      // Line 1: Name
      escposData += name + escpos.lineFeed();
      
      // Line 2: Qty x Price = Total (right aligned part)
      const details = `${qty} x ${price} = ${total}`;
      escposData += ' '.repeat(Math.max(0, 32 - details.length)) + details + escpos.lineFeed();
    }

    escposData += escpos.feed(1);

    // Footer (centered)
    if (footer) {
      escposData += escpos.alignCenter();
      escposData += footer;
      escposData += escpos.feed(1);
    }

    // Open cash drawer if requested
    if (openCashDrawer) {
      escposData += escpos.openCashDrawer();
    }

    // Feed and cut
    escposData += escpos.feed(2);
    if (cut) {
      escposData += escpos.cut();
    }

    await sendRawEscPos(escposData, printerName);
    
    res.json({ success: true, message: 'Receipt printed' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print raw ESC/POS commands
app.post('/print/raw', async (req, res) => {
  try {
    const { data, printer: printerName } = req.body;
    
    if (!data) {
      return res.status(400).json({ error: 'Data is required' });
    }

    let buffer;
    if (typeof data === 'string') {
      // If hex string, convert to buffer
      if (data.startsWith('0x') || /^[0-9A-Fa-f\s]+$/.test(data.replace(/\s/g, '').replace(/0x/g, ''))) {
        const hex = data.replace(/\s/g, '').replace(/0x/g, '');
        buffer = Buffer.from(hex, 'hex');
      } else {
        buffer = Buffer.from(data, 'binary');
      }
    } else {
      buffer = Buffer.from(data);
    }

    await sendRawEscPos(buffer, printerName);
    
    res.json({ success: true, message: 'Raw data sent' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// List printers
app.get('/printers', async (req, res) => {
  try {
    const printers = await listPrinters();
    const defaultPrinter = await getDefaultPrinter();
    
    res.json({
      printers: printers.map(name => ({
        name,
        isDefault: name === defaultPrinter
      })),
      default: defaultPrinter
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Start server
async function start() {
  await ensureTempDir();
  
  app.listen(PORT, () => {
    console.log(`\n🚀 ESC/POS Print Server running on http://0.0.0.0:${PORT}`);
    console.log(`📡 Accessible from network at http://<your-ip>:${PORT}\n`);
    
    console.log('\nAvailable endpoints:');
    console.log(`  GET  /health          - Check server and printer status`);
    console.log(`  GET  /printers        - List available printers`);
    console.log(`  POST /print/text       - Print plain text (ESC/POS)`);
    console.log(`  POST /print/receipt    - Print formatted receipt (ESC/POS)`);
    console.log(`  POST /print/raw        - Send raw ESC/POS commands\n`);
    
    // Show default printer
    getDefaultPrinter().then(printer => {
      if (printer) {
        console.log(`✓ Default printer: ${printer}\n`);
      } else {
        console.log('⚠ No default printer found. Please set up your printer in System Preferences.\n');
      }
    });
  });
}

start();

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  process.exit(0);
});
