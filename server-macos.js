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

// Print text file
app.post('/print/text', async (req, res) => {
  try {
    const { text, printer: printerName } = req.body;
    
    if (!text) {
      return res.status(400).json({ error: 'Text is required' });
    }

    const printer = printerName || await getDefaultPrinter();
    if (!printer) {
      return res.status(503).json({ error: 'No printer available. Please set up your printer in System Preferences.' });
    }

    // Create temp file
    const tempFile = path.join(TEMP_DIR, `print-${Date.now()}.txt`);
    await fs.writeFile(tempFile, text, 'utf8');

    // Print using lp command
    const cmd = `lp -d "${printer}" "${tempFile}"`;
    await execAsync(cmd);

    // Clean up
    await fs.unlink(tempFile).catch(() => {});

    res.json({ success: true, message: `Printed to ${printer}` });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print PDF or image
app.post('/print/file', async (req, res) => {
  try {
    const { filePath, printer: printerName } = req.body;
    
    if (!filePath) {
      return res.status(400).json({ error: 'filePath is required' });
    }

    const printer = printerName || await getDefaultPrinter();
    if (!printer) {
      return res.status(503).json({ error: 'No printer available' });
    }

    // Check if file exists
    try {
      await fs.access(filePath);
    } catch {
      return res.status(404).json({ error: 'File not found' });
    }

    // Print using lp command
    const cmd = `lp -d "${printer}" "${filePath}"`;
    await execAsync(cmd);

    res.json({ success: true, message: `Printed ${filePath} to ${printer}` });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print formatted receipt (plain text for thermal printers)
app.post('/print/receipt', async (req, res) => {
  try {
    const { 
      header = '',
      items = [],
      footer = '',
      printer: printerName
    } = req.body;

    const printer = printerName || await getDefaultPrinter();
    if (!printer) {
      return res.status(503).json({ error: 'No printer available' });
    }

    // Create plain text receipt (better for thermal printers)
    let text = '';
    
    // Header (centered)
    if (header) {
      const width = 32; // Typical thermal printer width
      const padding = Math.max(0, Math.floor((width - header.length) / 2));
      text += ' '.repeat(padding) + header + '\n';
      text += '='.repeat(width) + '\n\n';
    }

    // Items
    for (const item of items) {
      const name = (item.name || '').substring(0, 20).padEnd(20);
      const qty = item.qty || '';
      const price = item.price || '';
      const total = item.total || '';
      text += `${name} ${qty} x ${price} = ${total}\n`;
    }

    // Footer
    if (footer) {
      text += '\n' + footer + '\n';
    }

    // Add some spacing at the end
    text += '\n\n';

    // Save to temp file
    const tempFile = path.join(TEMP_DIR, `receipt-${Date.now()}.txt`);
    await fs.writeFile(tempFile, text, 'utf8');

    // Print using lp command
    const cmd = `lp -d "${printer}" "${tempFile}"`;
    await execAsync(cmd);

    // Clean up
    await fs.unlink(tempFile).catch(() => {});

    res.json({ success: true, message: `Receipt printed to ${printer}` });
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
    console.log(`\n🚀 Print Server (macOS) running on http://0.0.0.0:${PORT}`);
    console.log(`📡 Accessible from network at http://<your-ip>:${PORT}\n`);
    
    console.log('\nAvailable endpoints:');
    console.log(`  GET  /health          - Check server and printer status`);
    console.log(`  GET  /printers        - List available printers`);
    console.log(`  POST /print/text       - Print plain text`);
    console.log(`  POST /print/file       - Print file (PDF, image, etc.)`);
    console.log(`  POST /print/receipt    - Print formatted receipt\n`);
    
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
