const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const { exec } = require('child_process');
const { promisify } = require('util');
const fs = require('fs').promises;
const path = require('path');
const os = require('os');
const iconv = require('iconv-lite');
const QRCode = require('qrcode');
const JsBarcode = require('jsbarcode');
const { createCanvas, loadImage } = require('canvas');

const execAsync = promisify(exec);
const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors({
  origin: true, // Allow all origins (for local network access)
  credentials: false,
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));
app.use(bodyParser.json());
app.use(bodyParser.text({ type: 'text/plain' }));

// Serve static files (web interface)
app.use(express.static(path.join(__dirname, 'public')));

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
  
  // Set code page (for Latvian characters)
  // CP1257 = Windows Baltic (supports Latvian)
  setCodePage1257: () => ESC + '\x74' + '\x11', // ESC t 17 (CP1257)
  
  // Alternative: CP858 (supports more characters)
  setCodePage858: () => ESC + '\x74' + '\x13', // ESC t 19 (CP858)
  
  // UTF-8 mode (if supported)
  enableUTF8: () => ESC + '\x74' + '\x80', // ESC t 128 (UTF-8)
  
  // Barcode functions
  // Print barcode (CODE128 is most common and supports alphanumeric)
  // Format: GS k m n d1...dk NUL
  // m = 73 (0x49) for CODE128, n = number of data bytes, d1...dk = data, NUL = terminator
  barcodeCODE128: (data) => {
    const dataBuffer = Buffer.from(data, 'ascii');
    const n = dataBuffer.length;
    return GS + 'k' + '\x49' + String.fromCharCode(n) + dataBuffer.toString('binary') + '\x00';
  },
  
  // Print CODE39 barcode
  barcodeCODE39: (data, height = 50) => {
    const dataBuffer = Buffer.from(data, 'ascii');
    return GS + 'k' + '\x04' + String.fromCharCode(dataBuffer.length + 1) + dataBuffer.toString('binary') + '\x00';
  },
  
  // Set barcode height (1-255)
  barcodeHeight: (height = 50) => GS + 'h' + String.fromCharCode(Math.min(255, Math.max(1, height))),
  
  // Set barcode width (2-6, default 2)
  barcodeWidth: (width = 2) => GS + 'w' + String.fromCharCode(Math.min(6, Math.max(2, width))),
  
  // Set HRI (Human Readable Interpretation) position: 0=none, 1=above, 2=below, 3=above+below
  barcodeHRI: (position = 2) => GS + 'H' + String.fromCharCode(Math.min(3, Math.max(0, position))),
  
  // QR Code functions (ESC/POS QR code format)
  // Based on Epson ESC/POS specification
  // Function 180: Store QR code data - GS ( k [pL pH] 31 50 30 [data]
  // Function 181: Print QR code - GS ( k 03 00 31 51 30
  qrCode: (data, size = 4, errorCorrection = 49) => {
    const dataBuffer = Buffer.from(data, 'utf8');
    const dataLen = dataBuffer.length;
    const pL = dataLen & 0xFF;
    const pH = (dataLen >> 8) & 0xFF;
    
    // ESC/POS QR code sequence (Function 180 + 181):
    // 1. Model selection: GS ( k 03 00 31 43 [n] (n: 49='1', 50='2', 51='Micro')
    // 2. Size: GS ( k 03 00 31 45 [n] (n: 1-8)
    // 3. Error correction: GS ( k 03 00 31 45 [n] (n: 48='L', 49='M', 50='Q', 51='H')
    // 4. Store data: GS ( k [pL pH] 31 50 30 [data] (Function 180)
    // 5. Print: GS ( k 03 00 31 51 30 (Function 181)
    
    const model = '\x32'; // Model 2 (50 = 0x32 in ASCII)
    const sizeByte = String.fromCharCode(Math.min(8, Math.max(1, size)));
    const ecLevel = String.fromCharCode(errorCorrection);
    
    return GS + '(k' + '\x03\x00' + '\x31\x43' + model + // Model 2
           GS + '(k' + '\x03\x00' + '\x31\x45' + sizeByte + // Size
           GS + '(k' + '\x03\x00' + '\x31\x45' + ecLevel + // Error correction
           GS + '(k' + String.fromCharCode(pL) + String.fromCharCode(pH) + '\x31\x50\x30' + dataBuffer.toString('binary') + // Store (Function 180)
           GS + '(k' + '\x03\x00' + '\x31\x51\x30'; // Print (Function 181)
  },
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
    // First try to get from config
    const config = require('./config.json');
    if (config.printer && config.printer.name) {
      return config.printer.name;
    }
    
    // Fallback to system default
    const { stdout } = await execAsync('lpstat -d');
    const match = stdout.match(/system default destination:\s*(.+)/i);
    const systemDefault = match ? match[1].trim() : null;
    
    // Prefer thermal printer over Brother printer
    if (systemDefault && systemDefault.includes('Brother')) {
      // Try to find thermal printer
      const { stdout: printers } = await execAsync('lpstat -p');
      const thermalMatch = printers.match(/printer\s+(Printer_USB_Printer_Port[^\s]*)/i);
      if (thermalMatch) {
        return thermalMatch[1];
      }
    }
    
    return systemDefault;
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

// Transliterate Latvian characters to ASCII for thermal printers
function transliterateLatvian(text) {
  if (!text) return '';
  
  const transliterationMap = {
    'ā': 'a', 'Ā': 'A',
    'ē': 'e', 'Ē': 'E',
    'ī': 'i', 'Ī': 'I',
    'ō': 'o', 'Ō': 'O',
    'ū': 'u', 'Ū': 'U',
    'č': 'c', 'Č': 'C',
    'ģ': 'g', 'Ģ': 'G',
    'ķ': 'k', 'Ķ': 'K',
    'ļ': 'l', 'Ļ': 'L',
    'ņ': 'n', 'Ņ': 'N',
    'š': 's', 'Š': 'S',
    'ž': 'z', 'Ž': 'Z'
  };
  
  // Replace all Latvian characters with ASCII equivalents
  let result = text;
  for (const [latvian, ascii] of Object.entries(transliterationMap)) {
    result = result.replace(new RegExp(latvian, 'g'), ascii);
  }
  
  // Also handle any remaining non-ASCII characters that might cause issues
  // Replace any character outside ASCII range (0-127) with closest ASCII equivalent
  return result.replace(/[^\x00-\x7F]/g, (char) => {
    // If not in map, try to normalize
    return transliterationMap[char] || char.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x00-\x7F]/g, '');
  });
}

// Convert UTF-8 string to ASCII with transliteration
function convertToASCII(text) {
  if (!text) return Buffer.alloc(0);
  // Transliterate Latvian characters to ASCII
  const asciiText = transliterateLatvian(text);
  // Return as ASCII (latin1 encoding)
  return Buffer.from(asciiText, 'latin1');
}

// Generate QR code image and return as Buffer
async function generateQRCodeImage(data, size = 150) {
  try {
    const qrDataURL = await QRCode.toDataURL(data, {
      width: size,
      margin: 2,
      color: {
        dark: '#000000',
        light: '#FFFFFF'
      },
      errorCorrectionLevel: 'M'
    });
    return Buffer.from(qrDataURL.split(',')[1], 'base64');
  } catch (error) {
    console.error('Error generating QR code:', error);
    throw error;
  }
}

// Generate barcode image and return as Buffer
async function generateBarcodeImage(data, width = 2, height = 50) {
  try {
    // Calculate canvas width based on barcode length
    const canvasWidth = Math.min(300, data.length * 8 + 40); // Max 300px or based on data length
    const canvas = createCanvas(canvasWidth, height);
    JsBarcode(canvas, data, {
      format: 'CODE128',
      width: width,
      height: height,
      displayValue: true,
      fontSize: 10,
      margin: 5,
      background: '#FFFFFF',
      lineColor: '#000000'
    });
    return canvas.toBuffer('image/png');
  } catch (error) {
    console.error('Error generating barcode:', error);
    throw error;
  }
}

// Generate complete label image (text + QR code) for 58mm thermal printer
async function generateLabelImage(labelData) {
  const {
    title = 'LABORATORIJA',
    patientName = '',
    patientCode = '',
    dateOfBirth = '',
    testName = '',
    orderNumber = '',
    orderedAt = '',
    partLabel = '',
    barcodeText = ''
  } = labelData;

  // 58mm thermal printer = ~384 pixels at 203 DPI
  const labelWidth = 384;
  const padding = 10;
  const lineHeight = 20;
  const fontSize = 14;
  const titleFontSize = 18;
  
  // Calculate height needed
  let currentY = padding;
  let lines = [];
  
  // Title
  lines.push({ text: title, fontSize: titleFontSize, bold: true, align: 'center' });
  currentY += lineHeight + 5;
  
  // Patient info
  if (patientName) lines.push({ text: patientName.substring(0, 32), fontSize, align: 'left' });
  if (patientCode) lines.push({ text: 'P.K.: ' + patientCode.substring(0, 26), fontSize, align: 'left' });
  if (dateOfBirth) lines.push({ text: 'Dzim.: ' + dateOfBirth.substring(0, 25), fontSize, align: 'left' });
  
  // Test info
  if (testName) lines.push({ text: testName.substring(0, 32), fontSize, align: 'left' });
  if (orderNumber) lines.push({ text: 'Pasut.: ' + orderNumber.substring(0, 24), fontSize, align: 'left' });
  if (orderedAt) lines.push({ text: 'Dat.: ' + orderedAt.substring(0, 27), fontSize, align: 'left' });
  if (partLabel) lines.push({ text: 'Par.: ' + partLabel.substring(0, 27), fontSize, align: 'left' });
  
  // Calculate total height
  let totalHeight = padding * 2;
  totalHeight += lineHeight + 5; // Title
  totalHeight += lines.length * lineHeight; // Text lines
  totalHeight += 20; // Spacing before QR
  
  // Add QR code height if present
  let qrCodeHeight = 0;
  let qrCodeImage = null;
  if (barcodeText && barcodeText.trim().length > 0) {
    qrCodeHeight = 150; // QR code size
    totalHeight += qrCodeHeight + 10; // QR + spacing
    totalHeight += lineHeight; // Barcode text below QR
    
    // Generate QR code
    try {
      const qrBuffer = await generateQRCodeImage(barcodeText.trim(), 150);
      qrCodeImage = await loadImage(qrBuffer);
    } catch (error) {
      console.error('Error generating QR code for label image:', error);
    }
  }
  
  totalHeight += padding;
  
  // Create canvas with proper DPI settings for thermal printer
  // 58mm = 2.28 inches, at 203 DPI = ~463 pixels
  // But we'll use 384 pixels (standard for 58mm thermal)
  const canvas = createCanvas(labelWidth, totalHeight);
  const ctx = canvas.getContext('2d');
  
  // Set DPI metadata (important for printing)
  // This helps the printer driver understand the image dimensions
  canvas.width = labelWidth;
  canvas.height = totalHeight;
  
  // White background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, labelWidth, totalHeight);
  
  // Black text
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  
  currentY = padding;
  
  // Draw title
  ctx.font = `bold ${titleFontSize}px Arial`;
  ctx.textAlign = 'center';
  ctx.fillText(title, labelWidth / 2, currentY);
  currentY += lineHeight + 5;
  
  // Draw text lines
  ctx.font = `${fontSize}px Arial`;
  ctx.textAlign = 'left';
  for (const line of lines) {
    if (line.align === 'center') {
      ctx.textAlign = 'center';
      ctx.fillText(line.text, labelWidth / 2, currentY);
      ctx.textAlign = 'left';
    } else {
      ctx.fillText(line.text, padding, currentY);
    }
    currentY += lineHeight;
  }
  
  // Draw QR code if available
  if (qrCodeImage) {
    currentY += 20; // Spacing before QR
    const qrSize = 150;
    const qrX = (labelWidth - qrSize) / 2; // Center QR code
    ctx.drawImage(qrCodeImage, qrX, currentY, qrSize, qrSize);
    currentY += qrSize + 10;
    
    // Draw barcode text below QR
    ctx.font = `bold ${fontSize}px Arial`;
    ctx.textAlign = 'center';
    ctx.fillText(barcodeText.trim(), labelWidth / 2, currentY);
  }
  
  return canvas.toBuffer('image/png');
}

// Convert image buffer to ESC/POS raster format (1-bit bitmap)
// ESC/POS image format: GS v 0 m xL xH yL yH d1...dk
async function imageToEscPosRaster(imageBuffer, maxWidth = 384) {
  try {
    const img = await loadImage(imageBuffer);
    
    // Calculate dimensions (58mm printer = ~384 pixels at 203 DPI)
    // Limit width to printer width
    let width = Math.min(img.width, maxWidth);
    let height = img.height;
    
    // Scale proportionally if needed, but keep reasonable size
    if (img.width > maxWidth) {
      height = Math.floor((height * maxWidth) / img.width);
      width = maxWidth;
    }
    
    // Limit height to reasonable size (max 200 dots)
    if (height > 200) {
      width = Math.floor((width * 200) / height);
      height = 200;
    }
    
    // Create canvas and draw image
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);
    
    // Get image data and convert to 1-bit bitmap
    const imageData = ctx.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    
    // Convert to 1-bit (black/white)
    const bitmap = [];
    for (let y = 0; y < height; y++) {
      const row = [];
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = pixels[idx];
        const g = pixels[idx + 1];
        const b = pixels[idx + 2];
        // Convert to grayscale and threshold
        const gray = (r + g + b) / 3;
        row.push(gray < 128 ? 1 : 0); // 1 = black, 0 = white
      }
      bitmap.push(row);
    }
    
    // Convert bitmap to ESC/POS raster format
    // Format: GS v 0 m xL xH yL yH d1...dk
    // m = mode (0=normal, 1=double-width, 2=double-height, 3=quadruple)
    // xL, xH = width in BYTES (not pixels!) = Math.ceil(width / 8)
    // yL, yH = height in DOTS
    // Each byte represents 8 pixels (MSB first, left to right)
    
    const widthBytes = Math.ceil(width / 8); // Width in bytes
    const xL = widthBytes & 0xFF;
    const xH = (widthBytes >> 8) & 0xFF;
    const yL = height & 0xFF;
    const yH = (height >> 8) & 0xFF;
    const mode = 0; // Normal mode (no scaling)
    
    const rasterData = [];
    for (let y = 0; y < height; y++) {
      for (let byteIdx = 0; byteIdx < widthBytes; byteIdx++) {
        let byte = 0;
        const startPixel = byteIdx * 8;
        for (let bit = 0; bit < 8; bit++) {
          const pixelX = startPixel + bit;
          if (pixelX < width && bitmap[y][pixelX]) {
            byte |= (1 << (7 - bit)); // MSB first
          }
        }
        rasterData.push(byte);
      }
    }
    
    // Build ESC/POS raster command: GS v 0 m xL xH yL yH d1...dk
    console.log('Building raster command:', { width, height, widthBytes, xL, xH, yL, yH, mode, rasterDataLength: rasterData.length });
    
    const cmdParts = [
      Buffer.from(GS + 'v' + '\x00', 'binary'), // GS v 0
      Buffer.from([mode]), // Mode
      Buffer.from([xL, xH, yL, yH]), // Dimensions
      Buffer.from(rasterData) // Image data
    ];
    
    const result = Buffer.concat(cmdParts);
    console.log('Raster command total length:', result.length, 'bytes');
    console.log('First 20 bytes (hex):', result.slice(0, 20).toString('hex'));
    
    return result;
  } catch (error) {
    console.error('Error converting image to ESC/POS raster:', error);
    throw error;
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
  
  // Ensure data is a Buffer
  const bufferData = Buffer.isBuffer(data) ? data : Buffer.from(data, 'binary');
  
  // DEBUG: Log what we're writing
  console.log('Writing to file:', tempFile);
  console.log('Data length:', bufferData.length);
  const dataPreview = bufferData.toString('latin1').substring(0, 200);
  console.log('Data preview (first 200 chars):', dataPreview);
  console.log('Data ends with:', bufferData.toString('latin1').substring(Math.max(0, bufferData.length - 50)));
  
  // Write as binary
  await fs.writeFile(tempFile, bufferData);
  
  // DEBUG: Verify what was written
  const writtenData = await fs.readFile(tempFile);
  console.log('File written, length:', writtenData.length);
  console.log('File matches buffer:', writtenData.equals(bufferData) ? 'YES' : 'NO');

  // Try multiple methods to send data to printer
  let printSuccess = false;
  let lastError = null;
  
  // Method 1: lp with -o raw (direct ESC/POS)
  const cmd1 = `lp -d "${printer}" -o raw -o PageSize=Custom.58x0mm "${tempFile}"`;
  console.log('Trying print method 1 (lp -o raw):', cmd1);
  
  try {
    const result = await execAsync(cmd1, { timeout: 10000 });
    console.log('Print method 1 result:', result);
    printSuccess = true;
  } catch (error1) {
    console.log('Method 1 failed:', error1.message);
    lastError = error1;
    
    // Method 2: lp without page size
    const cmd2 = `lp -d "${printer}" -o raw "${tempFile}"`;
    console.log('Trying print method 2 (lp -o raw without page size):', cmd2);
    
    try {
      const result2 = await execAsync(cmd2, { timeout: 10000 });
      console.log('Print method 2 result:', result2);
      printSuccess = true;
    } catch (error2) {
      console.log('Method 2 failed:', error2.message);
      lastError = error2;
      
      // Method 3: Use cat to send directly to printer device
      // First, find the printer device path
      const deviceCmd = `lpstat -v "${printer}" 2>&1 | grep -oP 'device for .*?: \\K[^ ]+' || echo ''`;
      console.log('Trying to find printer device...');
      
      try {
        const deviceResult = await execAsync(deviceCmd, { timeout: 5000 });
        const devicePath = deviceResult.stdout.trim();
        
        if (devicePath && devicePath.startsWith('/dev/')) {
          console.log('Found device path:', devicePath);
          const cmd3 = `cat "${tempFile}" > "${devicePath}"`;
          console.log('Trying print method 3 (direct device write):', cmd3);
          
          try {
            await execAsync(cmd3, { timeout: 10000 });
            console.log('Print method 3 successful');
            printSuccess = true;
          } catch (error3) {
            console.log('Method 3 failed:', error3.message);
            lastError = error3;
          }
        } else {
          console.log('Could not find device path, skipping method 3');
        }
      } catch (deviceError) {
        console.log('Could not find device:', deviceError.message);
      }
      
      // Method 4: Try without -o raw (let CUPS process it)
      const cmd4 = `lp -d "${printer}" -o PageSize=Custom.58x0mm "${tempFile}"`;
      console.log('Trying print method 4 (lp without raw):', cmd4);
      
      try {
        const result4 = await execAsync(cmd4, { timeout: 10000 });
        console.log('Print method 4 result:', result4);
        printSuccess = true;
      } catch (error4) {
        console.log('Method 4 failed:', error4.message);
        lastError = error4;
      }
    }
  }
  
  if (!printSuccess) {
    console.error('All print methods failed. Last error:', lastError);
    throw new Error(`Failed to print: ${lastError?.message || 'Unknown error'}`);
  }
  
  // Clean up temp file after a delay to ensure print job is queued
  setTimeout(() => {
    fs.unlink(tempFile).catch(() => {
      console.log('Could not delete temp file:', tempFile);
    });
  }, 5000);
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
    let escposCommands = escpos.init(); // Initialize printer
    escposCommands += escpos.alignLeft(); // Left align
    escposCommands += escpos.textNormal(); // Normal text size
    
    // Convert text to ASCII with transliteration
    const textBuffer = convertToASCII(text);
    
    // Combine commands with text
    const commandsBuffer = Buffer.from(escposCommands, 'binary');
    const cutBuffer = Buffer.from(escpos.feed(2) + escpos.cut(), 'binary');
    const escposData = Buffer.concat([commandsBuffer, textBuffer, cutBuffer]);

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
      clinicName = '',
      clinicAddress = '',
      clinicRegNumber = '',
      clinicPhone = '',
      receiptNumber = '',
      date = '',
      time = '',
      pharmacist = '',
      customerInfo = null,
      items = [],
      subtotal = '',
      totalDiscount = '',
      vat = '',
      total = '',
      paymentMethod = '',
      footer = '',
      cut = true,
      openCashDrawer = false,
      printer: printerName
    } = req.body;

    // Build receipt text as string first (easier to work with)
    let receiptLines = [];
    
    // Helper to add line
    const addLine = (text = '') => receiptLines.push(text);

    // Debug: log received data
    console.log('Receipt data:', { clinicName, header, clinicAddress, clinicRegNumber, clinicPhone, doctorName: req.body.doctorName });

    // Header - Clinic name (use default if empty) - MUST be first!
    const clinicHeader = (clinicName || header || 'KLINIKAS APTIEKA').trim();
    if (clinicHeader) {
      // Add header as FIRST line
      addLine(clinicHeader);
    }

    // Clinic address and info (no spacing after header)
    if (clinicAddress) {
      const addr = clinicAddress.length > 28 ? clinicAddress.substring(0, 25) + '...' : clinicAddress;
      addLine(addr);
    }
    if (clinicRegNumber) {
      const reg = 'Reg. ' + clinicRegNumber;
      const regShort = reg.length > 32 ? reg.substring(0, 29) + '...' : reg;
      addLine(regShort);
    }
    if (clinicPhone) {
      addLine('Tel. ' + clinicPhone);
    }

    addLine('-'.repeat(32));

    // Receipt details
    if (receiptNumber) {
      addLine('Ceks: ' + receiptNumber);
    }
    if (date) {
      addLine('Datums: ' + date);
    }
    if (time) {
      addLine('Laiks: ' + time);
    }
    
    // Patient info
    if (customerInfo && customerInfo.name) {
      const patientLine = 'Pacients: ' + customerInfo.name;
      addLine(patientLine.length > 32 ? patientLine.substring(0, 29) + '...' : patientLine);
      if (customerInfo.code) {
        const codeLine = 'P.K.: ' + customerInfo.code;
        addLine(codeLine.length > 32 ? codeLine.substring(0, 29) + '...' : codeLine);
      }
    }
    
    // Doctor info
    if (req.body.doctorName) {
      const doctorLine = 'Arsts: ' + req.body.doctorName;
      addLine(doctorLine.length > 32 ? doctorLine.substring(0, 29) + '...' : doctorLine);
    }
    
    if (pharmacist) {
      const pharmLine = 'Kasieris: ' + pharmacist;
      addLine(pharmLine.length > 32 ? pharmLine.substring(0, 29) + '...' : pharmLine);
    }

    addLine('');
    addLine('-'.repeat(32));
    addLine('');

    // Items
    const doctorName = req.body.doctorName || '';
    console.log('Doctor name for items:', doctorName);
    items.forEach((item, index) => {
      // Increase name length limit for 58mm printer (can fit ~32 chars per line)
      const name = (item.name || '').substring(0, 32);
      const qty = item.qty || '';
      const price = item.price || '';
      const itemTotal = item.total || '';
      
      addLine(`${index + 1}. ${name}`);
      
      // Show doctor name under service if available
      if (doctorName && doctorName.trim().length > 0) {
        const doctorLine = '  Arsts: ' + doctorName;
        console.log('Adding doctor name under service:', doctorLine);
        addLine(doctorLine.length > 32 ? doctorLine.substring(0, 29) + '...' : doctorLine);
      }
      
      const details = `${qty} x ${price} = ${itemTotal}`;
      const detailsShort = details.length > 32 ? details.substring(0, 29) + '...' : details;
      const padding = Math.max(0, 32 - detailsShort.length);
      addLine(' '.repeat(padding) + detailsShort);
      
      if (item.discount && item.discount.amount) {
        const discountText = `Atlaide: -${item.discount.amount}`;
        const discountShort = discountText.length > 32 ? discountText.substring(0, 29) + '...' : discountText;
        const discountPadding = Math.max(0, 32 - discountShort.length);
        addLine(' '.repeat(discountPadding) + discountShort);
      }
      
      addLine('');
    });

    addLine('-'.repeat(32));
    addLine('');

    // Totals
    if (subtotal) {
      const label = 'Starpsumma:';
      const value = subtotal.length > 10 ? subtotal.substring(0, 10) : subtotal;
      const padding = Math.max(0, 32 - label.length - value.length);
      addLine(label + ' '.repeat(padding) + value);
    }
    if (totalDiscount) {
      const label = 'Atlaide:';
      const value = '-' + (totalDiscount.length > 9 ? totalDiscount.substring(0, 9) : totalDiscount);
      const padding = Math.max(0, 32 - label.length - value.length);
      addLine(label + ' '.repeat(padding) + value);
    }
    if (vat) {
      const label = 'PVN (12%):';
      const value = vat.length > 8 ? vat.substring(0, 8) : vat;
      const padding = Math.max(0, 32 - label.length - value.length);
      addLine(label + ' '.repeat(padding) + value);
    }
    
    addLine('');
    if (total) {
      const label = 'KOPA:';
      const value = total.length > 10 ? total.substring(0, 10) : total;
      const padding = Math.max(0, 32 - label.length - value.length);
      addLine(label + ' '.repeat(padding) + value);
    }

    addLine('');
    addLine('-'.repeat(32));
    addLine('');

    // Payment method
    if (paymentMethod) {
      const paymentText = paymentMethod === 'cash' ? 'Skaidra nauda' : 'KARTE';
      const paymentLine = 'Apmaksa: ' + paymentText;
      addLine(paymentLine.substring(0, 32));
    }

    // Generate fake POS receipt for card payments
    if (paymentMethod === 'card') {
      addLine('');
      addLine('-'.repeat(32));
      addLine('BANKAS TERMINALIS');
      addLine('-'.repeat(32));
      
      // Generate fake transaction details
      const posReceiptNumber = 'POS-' + Date.now().toString().slice(-8);
      const posDate = new Date().toLocaleDateString('lv-LV');
      const posTime = new Date().toLocaleTimeString('lv-LV', { hour: '2-digit', minute: '2-digit' });
      const posAuthCode = Math.floor(Math.random() * 900000 + 100000).toString(); // 6-digit auth code
      const posCardNumber = '**** **** **** ' + Math.floor(Math.random() * 9000 + 1000).toString(); // Last 4 digits
      
      addLine('Ceks: ' + posReceiptNumber);
      addLine('Datums: ' + posDate);
      addLine('Laiks: ' + posTime);
      addLine('Karte: ' + posCardNumber);
      addLine('Autorizacijas kods:');
      addLine(posAuthCode);
      addLine('Summa: ' + total);
      addLine('Statuss: APSTIPRINATS');
      addLine('-'.repeat(32));
    }

    addLine('');

    // Footer
    if (footer) {
      addLine(footer);
      addLine(''); // Add spacing after footer
    }

    addLine('');
    addLine('');

    // Build ESC/POS commands - simplified approach
    let escposCommands = escpos.init();
    escposCommands += escpos.feed(5); // Add more space at top to prevent clipping
    
    // Header is always first line in receiptLines array
    const headerText = receiptLines[0] && receiptLines[0].trim() ? receiptLines[0].trim() : '';
    
    console.log('Header:', { headerText, firstLine: receiptLines[0], totalLines: receiptLines.length });
    console.log('First 5 lines:', receiptLines.slice(0, 5));
    
    if (headerText) {
      console.log('Building receipt with header:', headerText);
      console.log('All receipt lines:', receiptLines.slice(0, 10));
      
      // Build complete receipt text
      const fullReceiptText = receiptLines.join('\n') + '\n';
      
      console.log('Full receipt text (first 300 chars):', fullReceiptText.substring(0, 300));
      
      // Printer skips beginning of buffer, so add padding and header once
      const buffers = [];
      
      // 1. Initialize printer
      buffers.push(Buffer.from(escpos.init(), 'binary'));
      
      // 2. Add padding (blank lines) to compensate for printer skipping
      // Printer seems to skip some bytes, so add padding
      buffers.push(convertToASCII('\n'.repeat(10))); // 10 lines padding
      
      // 3. Add header text ONCE (formatted: centered, bold, double size)
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(Buffer.from(escpos.textDouble(), 'binary'));
      buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
      buffers.push(convertToASCII(headerText + '\n'));
      buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
      buffers.push(Buffer.from(escpos.textNormal(), 'binary'));
      
      // 4. Add blank line after header
      buffers.push(convertToASCII('\n'));
      
      // 5. Add clinic info (address, reg, phone) - centered
      const restLines = receiptLines.slice(1);
      const separatorIndex = restLines.findIndex(line => line.trim().startsWith('-'));
      
      if (separatorIndex >= 0 && separatorIndex > 0) {
        const clinicInfoLines = restLines.slice(0, separatorIndex);
        const clinicInfoText = clinicInfoLines.join('\n') + '\n';
        buffers.push(convertToASCII(clinicInfoText));
        
        // 6. Switch to left alignment for receipt details
        buffers.push(Buffer.from(escpos.alignLeft(), 'binary'));
        
        // 7. Add separator and receipt details
        const receiptDetailsLines = restLines.slice(separatorIndex);
        const receiptDetailsText = receiptDetailsLines.join('\n');
        buffers.push(convertToASCII(receiptDetailsText));
      } else {
        buffers.push(convertToASCII(restLines.join('\n')));
      }
      
      // 8. Add blank lines before cut
      buffers.push(convertToASCII('\n\n'));
      
      // 9. Cut command at the end
      buffers.push(Buffer.from(escpos.cut(), 'binary'));
      
      // Combine
      const finalBuffer = Buffer.concat(buffers);
      
      console.log('Final buffer - init(), padding, header ONCE (formatted), then rest');
      
      console.log('Final buffer length:', finalBuffer.length);
      const bufferAsString = finalBuffer.toString('latin1');
      console.log('Header in buffer:', bufferAsString.includes(headerText) ? 'YES' : 'NO');
      console.log('Address in buffer:', bufferAsString.includes('Lileira') ? 'YES' : 'NO');
      console.log('Phone in buffer:', bufferAsString.includes('249243243') ? 'YES' : 'NO');
      console.log('Full buffer preview (first 300 chars):', bufferAsString.substring(0, 300));
      
      await sendRawEscPos(finalBuffer, printerName);
    } else {
      // Fallback: no header found, print everything normally
      console.log('No header found, printing all lines');
      escposCommands += escpos.alignLeft();
      escposCommands += escpos.textNormal();
      
      const receiptText = receiptLines.join('\n');
      const receiptBuffer = convertToASCII(receiptText);
      const commandsBuffer = Buffer.from(escposCommands, 'binary');
      const cutBuffer = Buffer.from(escpos.cut(), 'binary');
      const finalData = Buffer.concat([commandsBuffer, receiptBuffer, cutBuffer]);
      
      await sendRawEscPos(finalData, printerName);
    }
    
    res.json({ success: true, message: 'Receipt printed' });
  } catch (error) {
    console.error('Print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print lab sample label (58mm thermal)
app.post('/print/label', async (req, res) => {
  try {
    const {
      title = 'LABORATORIJA',
      patientName = '',
      patientCode = '',
      dateOfBirth = '',
      testName = '',
      orderNumber = '',
      orderedAt = '',
      partLabel = '', // e.g. "1/2"
      barcodeText = '',
      printer: printerName
    } = req.body;

    const printer = printerName || await getDefaultPrinter();
    if (!printer) {
      return res.status(500).json({ error: 'No printer available' });
    }

    // If barcodeText is provided, generate full label as image
    if (barcodeText && barcodeText.trim().length > 0) {
      console.log('Generating complete label image with QR code...');
      
      try {
        // Generate complete label image
        const labelImageBuffer = await generateLabelImage({
          title,
          patientName,
          patientCode,
          dateOfBirth,
          testName,
          orderNumber,
          orderedAt,
          partLabel,
          barcodeText: barcodeText.trim()
        });
        
        // Save image to temp file
        const imageTempFile = path.join(TEMP_DIR, `label-${Date.now()}.png`);
        await fs.writeFile(imageTempFile, labelImageBuffer);
        console.log('Label image saved to:', imageTempFile);
        console.log('Image buffer size:', labelImageBuffer.length, 'bytes');
        
        // Also save to Desktop for manual testing
        const desktopPath = path.join(os.homedir(), 'Desktop', `label-${Date.now()}.png`);
        try {
          await fs.writeFile(desktopPath, labelImageBuffer);
          console.log('Label image also saved to Desktop for manual testing:', desktopPath);
        } catch (desktopError) {
          console.log('Could not save to Desktop (this is OK):', desktopError.message);
        }
        
        // Verify file was written correctly
        const savedFileStats = await fs.stat(imageTempFile);
        console.log('Saved file size:', savedFileStats.size, 'bytes');
        
        if (savedFileStats.size === 0) {
          throw new Error('Failed to save image file - file is empty');
        }
        
        if (savedFileStats.size !== labelImageBuffer.length) {
          console.warn('File size mismatch! Buffer:', labelImageBuffer.length, 'File:', savedFileStats.size);
        }
        
        // Check if file exists and has content before printing
        const fileStats = await fs.stat(imageTempFile);
        console.log('Image file size:', fileStats.size, 'bytes');
        
        if (fileStats.size === 0) {
          throw new Error('Generated image file is empty');
        }
        
        // Print image using driver (without -o raw, so driver processes it)
        // Try multiple approaches to ensure printing works
        let printSuccess = false;
        let lastError = null;
        
        // Method 1: lp with media and fit-to-page options
        const printCmd1 = `lp -d "${printer}" -o media=Custom.58x0mm -o fit-to-page "${imageTempFile}"`;
        console.log('Trying print method 1:', printCmd1);
        
        try {
          const printResult = await execAsync(printCmd1, { timeout: 10000 });
          console.log('Print command executed successfully');
          
          if (printResult.stdout && printResult.stdout.trim()) {
            console.log('Print stdout:', printResult.stdout.trim());
          }
          if (printResult.stderr && printResult.stderr.trim()) {
            console.log('Print stderr:', printResult.stderr.trim());
          }
          
          printSuccess = true;
        } catch (error1) {
          console.log('Method 1 failed, trying method 2...');
          lastError = error1;
          
          // Method 2: Simple lp command
          const printCmd2 = `lp -d "${printer}" "${imageTempFile}"`;
          console.log('Trying print method 2:', printCmd2);
          
          try {
            const printResult2 = await execAsync(printCmd2, { timeout: 10000 });
            console.log('Print method 2 executed successfully');
            if (printResult2.stdout && printResult2.stdout.trim()) {
              console.log('Print stdout:', printResult2.stdout.trim());
            }
            printSuccess = true;
          } catch (error2) {
            console.log('Method 2 also failed, trying method 3...');
            lastError = error2;
            
            // Method 3: Use sips to fix image metadata (set DPI to 203 for thermal printer)
            const fixedImageFile = imageTempFile.replace('.png', '-fixed.png');
            // Fix DPI - use sips to set proper DPI for thermal printer (203 DPI is standard)
            const fixCmd = `sips -s format png --setProperty dpiWidth 203 --setProperty dpiHeight 203 "${imageTempFile}" --out "${fixedImageFile}"`;
            console.log('Trying print method 3 (fix PNG metadata with sips):', fixCmd);
            
            try {
              await execAsync(fixCmd, { timeout: 10000 });
              console.log('Image metadata fixed with sips');
              
              // Verify fixed file exists and has content
              const fixedStats = await fs.stat(fixedImageFile);
              console.log('Fixed image file size:', fixedStats.size, 'bytes');
              
              const fixedPrintCmd = `lp -d "${printer}" -o media=Custom.58x0mm "${fixedImageFile}"`;
              console.log('Printing fixed image:', fixedPrintCmd);
              const fixedPrintResult = await execAsync(fixedPrintCmd, { timeout: 10000 });
              console.log('Fixed image print executed');
              if (fixedPrintResult.stdout) console.log('Fixed print stdout:', fixedPrintResult.stdout.trim());
              printSuccess = true;
              
              // Clean up fixed file
              setTimeout(() => {
                fs.unlink(fixedImageFile).catch(() => {});
              }, 10000);
            } catch (error3) {
              console.log('Method 3 failed, trying method 4...');
              lastError = error3;
              
              // Method 4: Convert PNG to PDF and print PDF (macOS handles PDF better)
              const pdfTempFile = imageTempFile.replace('.png', '.pdf');
              const convertCmd = `sips -s format pdf "${imageTempFile}" --out "${pdfTempFile}"`;
              console.log('Trying print method 4 (convert to PDF):', convertCmd);
              
              try {
                await execAsync(convertCmd, { timeout: 10000 });
                console.log('PDF conversion successful');
                
                const pdfPrintCmd = `lp -d "${printer}" -o media=Custom.58x0mm "${pdfTempFile}"`;
                console.log('Printing PDF:', pdfPrintCmd);
                const pdfPrintResult = await execAsync(pdfPrintCmd, { timeout: 10000 });
                console.log('PDF print executed');
                if (pdfPrintResult.stdout) console.log('PDF print stdout:', pdfPrintResult.stdout);
                printSuccess = true;
                
                // Clean up PDF file
                setTimeout(() => {
                  fs.unlink(pdfTempFile).catch(() => {});
                }, 10000);
              } catch (error4) {
                console.log('Method 4 failed, trying method 5...');
                lastError = error4;
                
                // Method 5: Use ImageMagick to convert and fix image
                const magickFile = imageTempFile.replace('.png', '-magick.png');
                const magickCmd = `convert "${imageTempFile}" -density 203 -units PixelsPerInch -resize 384x "${magickFile}"`;
                console.log('Trying print method 5 (ImageMagick fix):', magickCmd);
                
                try {
                  await execAsync(magickCmd, { timeout: 10000 });
                  console.log('ImageMagick conversion successful');
                  
                  const magickPrintCmd = `lp -d "${printer}" -o media=Custom.58x0mm "${magickFile}"`;
                  console.log('Printing ImageMagick image:', magickPrintCmd);
                  const magickPrintResult = await execAsync(magickPrintCmd, { timeout: 10000 });
                  console.log('ImageMagick print executed');
                  if (magickPrintResult.stdout) console.log('ImageMagick print stdout:', magickPrintResult.stdout);
                  printSuccess = true;
                  
                  // Clean up ImageMagick file
                  setTimeout(() => {
                    fs.unlink(magickFile).catch(() => {});
                  }, 10000);
                } catch (error5) {
                  console.error('All print methods failed');
                  lastError = error5;
                }
              }
            }
          }
        }
        
        if (!printSuccess) {
          console.error('All print methods failed. Last error:', lastError);
          throw new Error(`Failed to print image: ${lastError?.message || 'Unknown error'}`);
        }
        
        // Wait a bit to ensure print job is queued
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        // Check print queue status
        try {
          const queueCheck = await execAsync(`lpq -P "${printer}" 2>&1 || lpstat -o "${printer}" 2>&1 | head -5`);
          console.log('Print queue status:', queueCheck.stdout || queueCheck.stderr);
        } catch (queueError) {
          console.log('Could not check queue status (this is OK):', queueError.message);
        }
        
        // Keep temp file longer for debugging (30 seconds)
        setTimeout(() => {
          fs.unlink(imageTempFile).catch(() => {
            console.log('Could not delete temp file:', imageTempFile);
          });
        }, 30000);
        
        res.json({ success: true, message: 'Label printed as image with QR code' });
        return;
      } catch (error) {
        console.error('Error printing label as image, falling back to text:', error);
        // Fall through to text-based printing
      }
    }

    // Fallback: Text-based printing (no QR code image)
    console.log('Printing label as text (no QR code image)...');
    const PADDING_LINES = 8; // Compensate for printer skipping
    const buffers = [];

    buffers.push(Buffer.from(escpos.init(), 'binary'));
    buffers.push(convertToASCII('\n'.repeat(PADDING_LINES)));

    // Add padding before title
    buffers.push(convertToASCII('\n'.repeat(8)));

    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
    buffers.push(convertToASCII((title || 'LABORATORIJA') + '\n'));
    buffers.push(Buffer.from(escpos.boldOff(), 'binary'));

    buffers.push(Buffer.from(escpos.alignLeft(), 'binary'));
    if (patientName) buffers.push(convertToASCII(patientName.substring(0, 32) + '\n'));
    if (patientCode) buffers.push(convertToASCII('P.K.: ' + patientCode.substring(0, 26) + '\n'));
    if (dateOfBirth) buffers.push(convertToASCII('Dzim.: ' + dateOfBirth.substring(0, 25) + '\n'));

    buffers.push(convertToASCII('\n'));
    if (testName) buffers.push(convertToASCII(testName.substring(0, 32) + '\n'));
    if (orderNumber) buffers.push(convertToASCII('Pasut.: ' + orderNumber.substring(0, 24) + '\n'));
    if (orderedAt) buffers.push(convertToASCII('Dat.: ' + orderedAt.substring(0, 27) + '\n'));
    if (partLabel) buffers.push(convertToASCII('Par.: ' + partLabel.substring(0, 27) + '\n'));

    // Add barcode text if provided
    if (barcodeText && barcodeText.trim().length > 0) {
      const trimmedBarcode = barcodeText.trim();
      console.log('Adding barcode text:', trimmedBarcode);
      
      // Add padding before barcode text
      buffers.push(convertToASCII('\n'.repeat(5)));
      
      // Center alignment and print barcode text in a readable format
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
      buffers.push(convertToASCII(`[${trimmedBarcode}]\n`));
      buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
      buffers.push(convertToASCII('\n'));
      
      // Reset to left alignment
      buffers.push(Buffer.from(escpos.alignLeft(), 'binary'));
    }

    buffers.push(convertToASCII('\n\n'));
    buffers.push(Buffer.from(escpos.cut(), 'binary'));

    const finalBuffer = Buffer.concat(buffers);
    await sendRawEscPos(finalBuffer, printerName);
    res.json({ success: true, message: 'Label printed' });
  } catch (error) {
    console.error('Print label error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print queue ticket (58mm thermal)
app.post('/print/ticket', async (req, res) => {
  try {
    const {
      ticketNumber = '',
      categoryName = '',
      time = '',
      printer: printerName
    } = req.body;

    const PADDING_LINES = 10;
    const buffers = [];

    buffers.push(Buffer.from(escpos.init(), 'binary'));
    buffers.push(convertToASCII('\n'.repeat(PADDING_LINES)));

    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    buffers.push(convertToASCII('Jusu numurs\n\n'));
    buffers.push(Buffer.from(escpos.textDouble(), 'binary'));
    buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
    buffers.push(convertToASCII((ticketNumber || '').substring(0, 32) + '\n'));
    buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    buffers.push(Buffer.from(escpos.textNormal(), 'binary'));
    if (categoryName) buffers.push(convertToASCII(categoryName.substring(0, 32) + '\n'));
    if (time) buffers.push(convertToASCII(time.substring(0, 32) + '\n'));
    buffers.push(convertToASCII('\n'));
    buffers.push(convertToASCII('Gaidiet, kamer numurs tiks izsaukts\n'));
    buffers.push(convertToASCII('\n\n'));
    buffers.push(Buffer.from(escpos.cut(), 'binary'));

    const finalBuffer = Buffer.concat(buffers);
    await sendRawEscPos(finalBuffer, printerName);
    res.json({ success: true, message: 'Ticket printed' });
  } catch (error) {
    console.error('Print ticket error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print image (converts to ESC/POS raster format)
app.post('/print/image', async (req, res) => {
  try {
    const { imageData, maxWidth = 384, printer: printerName } = req.body;
    
    if (!imageData) {
      return res.status(400).json({ error: 'imageData is required (base64 encoded image)' });
    }

    // Convert base64 data URL to buffer
    let imageBuffer;
    try {
      // Handle data URL format: "data:image/png;base64,..." or just base64 string
      const base64Data = imageData.includes(',') ? imageData.split(',')[1] : imageData;
      imageBuffer = Buffer.from(base64Data, 'base64');
    } catch (error) {
      return res.status(400).json({ error: 'Invalid image data format. Expected base64 encoded image.' });
    }

    const buffers = [];
    buffers.push(Buffer.from(escpos.init(), 'binary'));
    buffers.push(convertToASCII('\n'.repeat(8))); // Padding
    
    // Center alignment for image
    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    
    // Convert image to ESC/POS raster format
    console.log('Converting image to ESC/POS raster format...');
    const rasterData = await imageToEscPosRaster(imageBuffer, maxWidth);
    buffers.push(rasterData);
    
    buffers.push(convertToASCII('\n\n')); // Feed after image
    buffers.push(Buffer.from(escpos.alignLeft(), 'binary'));
    buffers.push(Buffer.from(escpos.cut(), 'binary'));

    const finalBuffer = Buffer.concat(buffers);
    await sendRawEscPos(finalBuffer, printerName);
    
    res.json({ success: true, message: 'Image printed' });
  } catch (error) {
    console.error('Print image error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print X-Report (interim sales report)
app.post('/print/x-report', async (req, res) => {
  try {
    const {
      clinicName,
      clinicAddress,
      clinicPhone,
      reportData,
      printer: printerName
    } = req.body;

    if (!reportData) {
      return res.status(400).json({ error: 'Report data is required' });
    }

    const buffers = [];
    
    // Initialize printer
    buffers.push(Buffer.from(escpos.init(), 'binary'));
    
    // Padding at start
    buffers.push(convertToASCII('\n'.repeat(10)));
    
    // Header - Clinic name (bold, centered)
    if (clinicName) {
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
      buffers.push(convertToASCII(clinicName + '\n'));
      buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    }
    
    // Address and phone
    if (clinicAddress) {
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(convertToASCII(clinicAddress + '\n'));
    }
    if (clinicPhone) {
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(convertToASCII(clinicPhone + '\n'));
    }
    
    buffers.push(convertToASCII('\n'));
    
    // X-Report title (bold, centered)
    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
    buffers.push(convertToASCII('*** X - ATSKAITE ***\n'));
    buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    buffers.push(convertToASCII('\n'));
    
    // Report date and time
    const now = new Date();
    const dateStr = now.toLocaleDateString('lv-LV');
    const timeStr = now.toLocaleTimeString('lv-LV', { hour: '2-digit', minute: '2-digit' });
    buffers.push(Buffer.from(escpos.alignLeft(), 'binary'));
    buffers.push(convertToASCII(`Datums: ${dateStr} ${timeStr}\n`));
    buffers.push(convertToASCII('-'.repeat(32) + '\n\n'));
    
    // Turnover by payment methods
    if (reportData.paymentMethods) {
      buffers.push(convertToASCII('Apgrozijums pec apmaksas:\n'));
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      
      let totalCashless = 0;
      if (reportData.paymentMethods.cash !== undefined) {
        const cashLine = `Skaidra nauda: ${reportData.paymentMethods.cash.toFixed(2)}`;
        buffers.push(convertToASCII(cashLine.padEnd(32) + '\n'));
      }
      
      if (reportData.paymentMethods.cards) {
        reportData.paymentMethods.cards.forEach((card, index) => {
          const cardLine = `${index + 1}. ${card.name}: ${card.amount.toFixed(2)}`;
          buffers.push(convertToASCII(cardLine.padEnd(32) + '\n'));
          totalCashless += card.amount;
        });
      }
      
      if (totalCashless > 0) {
        const cashlessLine = `Kopa bezsk. apgr.: ${totalCashless.toFixed(2)}`;
        buffers.push(convertToASCII(cashlessLine.padEnd(32) + '\n'));
      }
      
      const totalTurnover = (reportData.paymentMethods.cash || 0) + totalCashless;
      if (totalTurnover > 0) {
        buffers.push(convertToASCII('-'.repeat(32) + '\n'));
        const totalLine = `Kopa apgr.: ${totalTurnover.toFixed(2)}`;
        buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
        buffers.push(convertToASCII(totalLine.padEnd(32) + '\n'));
        buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
      }
      
      buffers.push(convertToASCII('\n'));
    }
    
    // Summary statistics
    if (reportData.summary) {
      buffers.push(convertToASCII('Statistika:\n'));
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      
      if (reportData.summary.totalSales !== undefined) {
        const salesLine = `Pardotie ceki: ${reportData.summary.totalSales.toFixed(2)}`;
        buffers.push(convertToASCII(salesLine.padEnd(32) + '\n'));
      }
      
      if (reportData.summary.transactionCount !== undefined) {
        const countLine = `Ceku skaits: ${reportData.summary.transactionCount}`;
        buffers.push(convertToASCII(countLine.padEnd(32) + '\n'));
      }
      
      if (reportData.summary.totalDiscount !== undefined && reportData.summary.totalDiscount > 0) {
        const discountLine = `Atlaide: ${reportData.summary.totalDiscount.toFixed(2)}`;
        buffers.push(convertToASCII(discountLine.padEnd(32) + '\n'));
      }
      
      buffers.push(convertToASCII('\n'));
    }
    
    // Grand total
    if (reportData.grandTotal !== undefined) {
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
      const grandTotalLine = `G.TOTAL: ${reportData.grandTotal.toFixed(2)}`;
      buffers.push(convertToASCII(grandTotalLine.padEnd(32) + '\n'));
      buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    }
    
    buffers.push(convertToASCII('\n'));
    
    // Footer padding (9.5 lines)
    buffers.push(convertToASCII('\n'.repeat(9)));
    buffers.push(convertToASCII('\n')); // Half line (just one more newline)
    
    // Footer
    buffers.push(convertToASCII('-'.repeat(32) + '\n'));
    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    buffers.push(convertToASCII(`Ceks Nr.${reportData.receiptNumber || 'X'}\n`));
    buffers.push(convertToASCII(`${dateStr} ${timeStr}\n`));
    buffers.push(convertToASCII('\n'));
    
    // Cut paper
    buffers.push(Buffer.from(escpos.cut(), 'binary'));
    
    // Combine all buffers
    const finalBuffer = Buffer.concat(buffers);
    
    // Send to printer
    await sendRawEscPos(finalBuffer, printerName);
    
    res.json({ success: true, message: 'X-Report printed successfully' });
  } catch (error) {
    console.error('X-Report print error:', error);
    res.status(500).json({ error: error.message });
  }
});

// Print Z-Report (end of day report with all items)
app.post('/print/z-report', async (req, res) => {
  try {
    const {
      clinicName,
      clinicAddress,
      clinicPhone,
      reportData,
      printer: printerName
    } = req.body;

    if (!reportData) {
      return res.status(400).json({ error: 'Report data is required' });
    }

    const buffers = [];
    
    // Initialize printer
    buffers.push(Buffer.from(escpos.init(), 'binary'));
    
    // Padding at start
    buffers.push(convertToASCII('\n'.repeat(10)));
    
    // Header - Clinic name (bold, centered)
    if (clinicName) {
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
      buffers.push(convertToASCII(clinicName + '\n'));
      buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    }
    
    // Address and phone
    if (clinicAddress) {
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(convertToASCII(clinicAddress + '\n'));
    }
    if (clinicPhone) {
      buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
      buffers.push(convertToASCII(clinicPhone + '\n'));
    }
    
    buffers.push(convertToASCII('\n'));
    
    // Z-Report title (bold, centered)
    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
    buffers.push(convertToASCII('*** Z - ATSKAITE ***\n'));
    buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    buffers.push(convertToASCII('\n'));
    
    // Report date and time
    const now = new Date();
    const dateStr = now.toLocaleDateString('lv-LV');
    const timeStr = now.toLocaleTimeString('lv-LV', { hour: '2-digit', minute: '2-digit' });
    buffers.push(Buffer.from(escpos.alignLeft(), 'binary'));
    buffers.push(convertToASCII(`Datums: ${dateStr} ${timeStr}\n`));
    buffers.push(convertToASCII('-'.repeat(32) + '\n\n'));
    
    // All sold items
    if (reportData.items && reportData.items.length > 0) {
      buffers.push(convertToASCII('Pardotie preces/pakalpojumi:\n'));
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      
      reportData.items.forEach((item, index) => {
        const itemName = (item.name || 'N/A').substring(0, 24);
        const qty = item.quantity || 1;
        const price = (item.unitPrice || 0).toFixed(2);
        const total = (item.totalPrice || 0).toFixed(2);
        
        // Item name
        buffers.push(convertToASCII(`${index + 1}. ${itemName}\n`));
        
        // Quantity, price, total
        const details = `${qty} x ${price} = ${total}`;
        buffers.push(convertToASCII('  ' + details.padEnd(30) + '\n'));
        
        // Discount if any
        if (item.discountPercent && item.discountPercent > 0) {
          const discountText = `Atlaide: ${item.discountPercent}%`;
          buffers.push(convertToASCII('  ' + discountText.padEnd(30) + '\n'));
        }
        
        buffers.push(convertToASCII('\n'));
      });
      
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      buffers.push(convertToASCII('\n'));
    }
    
    // Turnover by payment methods
    if (reportData.paymentMethods) {
      buffers.push(convertToASCII('Apgrozijums pec apmaksas:\n'));
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      
      let totalCashless = 0;
      if (reportData.paymentMethods.cash !== undefined) {
        const cashLine = `Skaidra nauda: ${reportData.paymentMethods.cash.toFixed(2)}`;
        buffers.push(convertToASCII(cashLine.padEnd(32) + '\n'));
      }
      
      if (reportData.paymentMethods.cards) {
        reportData.paymentMethods.cards.forEach((card, index) => {
          const cardLine = `${index + 1}. ${card.name}: ${card.amount.toFixed(2)}`;
          buffers.push(convertToASCII(cardLine.padEnd(32) + '\n'));
          totalCashless += card.amount;
        });
      }
      
      if (totalCashless > 0) {
        const cashlessLine = `Kopa bezsk. apgr.: ${totalCashless.toFixed(2)}`;
        buffers.push(convertToASCII(cashlessLine.padEnd(32) + '\n'));
      }
      
      const totalTurnover = (reportData.paymentMethods.cash || 0) + totalCashless;
      if (totalTurnover > 0) {
        buffers.push(convertToASCII('-'.repeat(32) + '\n'));
        const totalLine = `Kopa apgr.: ${totalTurnover.toFixed(2)}`;
        buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
        buffers.push(convertToASCII(totalLine.padEnd(32) + '\n'));
        buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
      }
      
      buffers.push(convertToASCII('\n'));
    }
    
    // Summary statistics
    if (reportData.summary) {
      buffers.push(convertToASCII('Statistika:\n'));
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      
      if (reportData.summary.totalSales !== undefined) {
        const salesLine = `Pardotie ceki: ${reportData.summary.totalSales.toFixed(2)}`;
        buffers.push(convertToASCII(salesLine.padEnd(32) + '\n'));
      }
      
      if (reportData.summary.transactionCount !== undefined) {
        const countLine = `Ceku skaits: ${reportData.summary.transactionCount}`;
        buffers.push(convertToASCII(countLine.padEnd(32) + '\n'));
      }
      
      if (reportData.summary.totalDiscount !== undefined && reportData.summary.totalDiscount > 0) {
        const discountLine = `Atlaide: ${reportData.summary.totalDiscount.toFixed(2)}`;
        buffers.push(convertToASCII(discountLine.padEnd(32) + '\n'));
      }
      
      if (reportData.summary.totalItems !== undefined) {
        const itemsLine = `Precu skaits: ${reportData.summary.totalItems}`;
        buffers.push(convertToASCII(itemsLine.padEnd(32) + '\n'));
      }
      
      buffers.push(convertToASCII('\n'));
    }
    
    // Grand total
    if (reportData.grandTotal !== undefined) {
      buffers.push(convertToASCII('-'.repeat(32) + '\n'));
      buffers.push(Buffer.from(escpos.boldOn(), 'binary'));
      const grandTotalLine = `G.TOTAL: ${reportData.grandTotal.toFixed(2)}`;
      buffers.push(convertToASCII(grandTotalLine.padEnd(32) + '\n'));
      buffers.push(Buffer.from(escpos.boldOff(), 'binary'));
    }
    
    buffers.push(convertToASCII('\n'));
    
    // Footer padding (9.5 lines)
    buffers.push(convertToASCII('\n'.repeat(9)));
    buffers.push(convertToASCII('\n')); // Half line
    
    // Footer
    buffers.push(convertToASCII('-'.repeat(32) + '\n'));
    buffers.push(Buffer.from(escpos.alignCenter(), 'binary'));
    buffers.push(convertToASCII(`Ceks Nr.${reportData.receiptNumber || 'Z'}\n`));
    buffers.push(convertToASCII(`${dateStr} ${timeStr}\n`));
    buffers.push(convertToASCII('SMENAS BEIGAS\n')); // End of shift
    buffers.push(convertToASCII('\n'));
    
    // Cut paper
    buffers.push(Buffer.from(escpos.cut(), 'binary'));
    
    // Combine all buffers
    const finalBuffer = Buffer.concat(buffers);
    
    // Send to printer
    await sendRawEscPos(finalBuffer, printerName);
    
    res.json({ success: true, message: 'Z-Report printed successfully' });
  } catch (error) {
    console.error('Z-Report print error:', error);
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
    console.log(`  GET  /                - Web interface`);
    console.log(`  GET  /health          - Check server and printer status`);
    console.log(`  GET  /printers        - List available printers`);
    console.log(`  POST /print/text       - Print plain text (ESC/POS)`);
    console.log(`  POST /print/receipt    - Print formatted receipt (ESC/POS)`);
    console.log(`  POST /print/label      - Print lab sample label (58mm)`);
    console.log(`  POST /print/ticket     - Print queue ticket (58mm)`);
    console.log(`  POST /print/image      - Print image (converts to ESC/POS raster)`);
    console.log(`  POST /print/x-report   - Print X-Report (interim sales report)`);
    console.log(`  POST /print/z-report   - Print Z-Report (end of day report with items)`);
    console.log(`  POST /print/raw        - Send raw ESC/POS commands\n`);
    console.log(`🌐 Web interface available at: http://0.0.0.0:${PORT}\n`);
    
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
