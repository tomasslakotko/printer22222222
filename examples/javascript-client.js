/**
 * JavaScript/Node.js client for Printer Server
 * Usage: node examples/javascript-client.js
 */

const http = require('http');

const PRINTER_SERVER = 'http://192.168.1.110:3000';
const PRINTER_NAME = 'Printer_USB_Printer_Port';

class PrinterClient {
  constructor(serverUrl, printerName) {
    this.serverUrl = serverUrl;
    this.printerName = printerName;
  }

  async request(endpoint, method = 'GET', data = null) {
    return new Promise((resolve, reject) => {
      const url = new URL(endpoint, this.serverUrl);
      const options = {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: method,
        headers: {
          'Content-Type': 'application/json',
        },
      };

      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            const result = JSON.parse(body);
            resolve(result);
          } catch (e) {
            resolve(body);
          }
        });
      });

      req.on('error', (error) => {
        reject(error);
      });

      if (data) {
        req.write(JSON.stringify(data));
      }
      req.end();
    });
  }

  async checkHealth() {
    return await this.request('/health');
  }

  async printText(text) {
    return await this.request('/print/text', 'POST', {
      text,
      printer: this.printerName,
    });
  }

  async printReceipt(receipt) {
    return await this.request('/print/receipt', 'POST', {
      ...receipt,
      printer: this.printerName,
    });
  }
}

// Example usage
async function main() {
  const client = new PrinterClient(PRINTER_SERVER, PRINTER_NAME);

  try {
    // Check server health
    console.log('Checking server health...');
    const health = await client.checkHealth();
    console.log('Server status:', health);

    // Print text
    console.log('\nPrinting text...');
    await client.printText('Hello from POS System!\nTest print.\n');

    // Print receipt
    console.log('\nPrinting receipt...');
    await client.printReceipt({
      header: 'МОЙ МАГАЗИН',
      items: [
        { name: 'Товар 1', qty: '2', price: '100₽', total: '200₽' },
        { name: 'Товар 2', qty: '1', price: '50₽', total: '50₽' },
      ],
      footer: 'Спасибо за покупку!',
      cut: true,
    });

    console.log('\n✅ All prints sent successfully!');
  } catch (error) {
    console.error('❌ Error:', error.message);
  }
}

if (require.main === module) {
  main();
}

module.exports = PrinterClient;
