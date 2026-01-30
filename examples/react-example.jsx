/**
 * React component example for POS integration
 * Install: npm install axios
 */

import React, { useState } from 'react';
import axios from 'axios';

const PRINTER_SERVER = 'http://192.168.1.110:3000';
const PRINTER_NAME = 'Printer_USB_Printer_Port';

function POSPrinter() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const printReceipt = async () => {
    setLoading(true);
    try {
      const response = await axios.post(`${PRINTER_SERVER}/print/receipt`, {
        header: 'МОЙ МАГАЗИН',
        items: items,
        footer: 'Спасибо за покупку!',
        printer: PRINTER_NAME,
        cut: true,
      });
      
      console.log('Print result:', response.data);
      alert('Чек отправлен на печать!');
    } catch (error) {
      console.error('Print error:', error);
      alert('Ошибка печати: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const addItem = (name, qty, price) => {
    const total = (parseFloat(qty) * parseFloat(price)).toFixed(2);
    setItems([...items, { name, qty, price: `$${price}`, total: `$${total}` }]);
  };

  return (
    <div>
      <h2>POS System</h2>
      <button onClick={printReceipt} disabled={loading || items.length === 0}>
        {loading ? 'Печать...' : 'Печать чека'}
      </button>
      {/* Your POS UI here */}
    </div>
  );
}

export default POSPrinter;
