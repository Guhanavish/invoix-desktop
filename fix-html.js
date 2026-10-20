const fs = require('fs');
const path = require('path');

const htmlPath = path.join(__dirname, 'src', 'dist', 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

// Remove type="module" and crossorigin
html = html.replace(/ type="module"/g, '');
html = html.replace(/ crossorigin/g, '');

// Find the script tag
const start = html.indexOf('<script');
const end = html.indexOf('</script>') + '</script>'.length;
const scriptTag = html.slice(start, end);

// Remove the script tag from wherever it is
html = html.replace(scriptTag, '');

// Insert it before </body>
html = html.replace('</body>', '  ' + scriptTag + '\n  </body>');

fs.writeFileSync(htmlPath, html);
console.log('HTML fixed');
