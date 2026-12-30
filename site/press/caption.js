'use strict';
const button = document.getElementById('copy-caption');
const caption = document.getElementById('caption');
button.hidden = false;
button.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(caption.innerText);
    button.textContent = 'Caption and link copied';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(caption);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent = 'Text selected. Use Copy on your device.';
  }
});
