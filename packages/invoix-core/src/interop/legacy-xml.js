'use strict';

/**
 * Pure JavaScript tolerant XML parser for legacy accounting package XML messages.
 * Case-insensitive element matching, attributes extraction, and nested elements.
 */
function parseLegacyXml(xmlString) {
  if (!xmlString || typeof xmlString !== 'string') {
    return { root: null, error: 'Empty XML input' };
  }

  // Strip XML declaration, comments and whitespace
  let clean = xmlString
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  // Simple, robust tokenizer
  let pos = 0;
  function parseNode() {
    while (pos < clean.length && clean[pos] !== '<') pos++;
    if (pos >= clean.length) return null;

    // Check closing tag
    if (clean.slice(pos, pos + 2) === '</') {
      const closeEnd = clean.indexOf('>', pos);
      pos = closeEnd + 1;
      return null;
    }

    // Opening or self-closing tag
    const tagEnd = clean.indexOf('>', pos);
    if (tagEnd === -1) return null;

    const tagContent = clean.slice(pos + 1, tagEnd).trim();
    const isSelfClosing = tagContent.endsWith('/');
    const cleanTagContent = isSelfClosing ? tagContent.slice(0, -1).trim() : tagContent;

    // Split name and attributes
    const firstSpace = cleanTagContent.search(/\s/);
    let tagName = '';
    let attrStr = '';
    if (firstSpace === -1) {
      tagName = cleanTagContent;
    } else {
      tagName = cleanTagContent.slice(0, firstSpace);
      attrStr = cleanTagContent.slice(firstSpace + 1);
    }

    // Parse attributes
    const attributes = {};
    const attrRegex = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let match;
    while ((match = attrRegex.exec(attrStr)) !== null) {
      const key = match[1];
      const val = match[2] !== undefined ? match[2] : (match[3] !== undefined ? match[3] : match[4]);
      attributes[key] = val;
    }

    pos = tagEnd + 1;
    const children = [];
    let textContent = '';

    if (!isSelfClosing) {
      while (pos < clean.length) {
        if (clean.slice(pos, pos + 2) === '</') {
          const closeEnd = clean.indexOf('>', pos);
          const closeTag = clean.slice(pos + 2, closeEnd).trim();
          pos = closeEnd + 1;
          if (closeTag.toUpperCase() === tagName.toUpperCase()) {
            break;
          }
        } else if (clean[pos] === '<') {
          const childNode = parseNode();
          if (childNode) {
            children.push(childNode);
          }
        } else {
          const nextTag = clean.indexOf('<', pos);
          if (nextTag === -1) {
            textContent += clean.slice(pos);
            pos = clean.length;
          } else {
            textContent += clean.slice(pos, nextTag);
            pos = nextTag;
          }
        }
      }
    }

    return {
      tag: tagName,
      attributes,
      text: textContent.trim(),
      children
    };
  }

  const root = parseNode();
  return { root };
}

/**
 * Escapes XML special characters.
 */
function escapeXml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Builds legacy XML request envelope.
 */
function buildLegacyRequestXml(reportName, sqlRequest = '') {
  return [
    '<ENVELOPE>',
    '  <HEADER>',
    '    <TALLYREQUEST Export Data="Export Data"/>',
    '  </HEADER>',
    '  <BODY>',
    '    <EXPORTDATA>',
    '      <REQUESTDESC>',
    `        <REPORTNAME>${escapeXml(reportName)}</REPORTNAME>`,
    sqlRequest ? `        <SQLREQUEST>${escapeXml(sqlRequest)}</SQLREQUEST>` : '',
    '        <TYPE>Collection</TYPE>',
    '        <METHOD>Export Data</METHOD>',
    '        <STATICVARIABLES>',
    '          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>',
    '        </STATICVARIABLES>',
    '      </REQUESTDESC>',
    '      <REQUESTDATA/>',
    '    </EXPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>'
  ].filter(Boolean).join('\n');
}

/**
 * Builds legacy XML response envelope for Invoix data export.
 */
function buildLegacyResponseXml(reportName, innerXml) {
  return [
    '<ENVELOPE>',
    '  <HEADER>',
    '    <TALLYREQUEST Export Data="Export Data">',
    '      <STATUS>Success</STATUS>',
    '    </TALLYREQUEST>',
    '  </HEADER>',
    '  <BODY>',
    '    <EXPORTDATA>',
    '      <REQUESTDESC>',
    `        <REPORTNAME>${escapeXml(reportName)}</REPORTNAME>`,
    '        <STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>',
    '      </REQUESTDESC>',
    '      <REQUESTDATA>',
    innerXml,
    '      </REQUESTDATA>',
    '    </EXPORTDATA>',
    '  </BODY>',
    '</ENVELOPE>'
  ].join('\n');
}

module.exports = {
  parseLegacyXml,
  buildLegacyRequestXml,
  buildLegacyResponseXml,
  escapeXml
};
