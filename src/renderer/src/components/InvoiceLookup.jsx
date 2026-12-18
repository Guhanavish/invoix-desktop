import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';

export default function InvoiceLookup({
  kind, field, records, value, selected, onSelect, onClear, onEdit, onAddNew, searchInputRef,
}) {
  const isParty = kind === 'customer';
  const inputId = useId();
  const listId = inputId + '-options';
  const localRef = useRef(null);
  const input = searchInputRef || localRef;
  const [query, setQuery] = useState(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [position, setPosition] = useState(null);
  const term = query.trim().toLowerCase();
  const matches = records.filter(record => (record.name || '').toLowerCase().includes(term)
    || (isParty && (record.gstin || '').toLowerCase().includes(term))).slice(0, 10);

  useEffect(() => { setQuery(value); }, [value]);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = input.current.getBoundingClientRect();
      const width = Math.min(Math.max(rect.width, 270), window.innerWidth - 24);
      const below = window.innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const placeAbove = below < 210 && above > below;
      setPosition({
        width, left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)),
        maxHeight: Math.max(0, Math.min(260, placeAbove ? above : below)),
        ...(placeAbove ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, input]);

  useEffect(() => {
    if (open && active >= 0) document.getElementById(listId + '-' + active)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, listId]);

  function choose(index) {
    setOpen(false);
    if (index === matches.length) onAddNew(query);
    else if (matches[index]) {
      onSelect(matches[index]);
      setQuery(matches[index].name);
    }
  }

  function handleKey(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      setActive(index => event.key === 'ArrowDown' ? Math.min(index + 1, matches.length)
        : index < 0 ? matches.length : Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open) {
      if (active >= 0) {
        event.preventDefault();
        choose(active);
      } else if (matches.length > 0) {
        // Enter with no highlighted row picks the first match instead of doing nothing.
        event.preventDefault();
        choose(0);
      } else if (query.trim()) {
        event.preventDefault();
        choose(matches.length);
      }
    } else if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false);
      if (selected) setQuery(value);
    }
  }

  return <div className={'invoice-lookup' + (isParty ? '' : ' compact')}>
    <input ref={input} data-field={field} id={isParty ? 'invoice-party' : inputId} className="input" role="combobox"
      aria-label={isParty ? 'Bill to' : 'Line item description'} aria-expanded={open} aria-autocomplete="list"
      aria-controls={open ? listId : undefined} aria-activedescendant={open && active >= 0 ? listId + '-' + active : undefined}
      placeholder={isParty ? 'Search party by name or GSTIN…' : 'Search or enter a description…'} value={query}
      readOnly={selected && !isParty}
      title={selected && !isParty ? 'Clear the selected product to edit the description' : undefined}
      onFocus={() => { setActive(-1); setOpen(true); }}
      onBlur={() => { setOpen(false); if (selected) setQuery(value); }}
      onChange={event => {
        const text = event.target.value;
        setQuery(text);
        setActive(-1);
        setOpen(true);
        if (!selected) onEdit?.(text);
        if (isParty && selected && !text) onClear();
      }}
      onKeyDown={handleKey} />
    {selected && <button type="button" className="btn btn-ghost btn-sm" aria-label={'Clear ' + kind}
      onClick={() => { setQuery(''); onClear(); }}><X size={13} /></button>}
    {!isParty && <button type="button" className="btn btn-ghost btn-sm" aria-label="Add product or service"
      onClick={() => onAddNew(query)}><Plus size={12} /> Add</button>}
    {open && position && createPortal(
      <div className="invoice-lookup-list" id={listId} role="listbox" aria-label={isParty ? 'Customers' : 'Products and services'} style={position}
        onMouseDown={event => event.preventDefault()}>
        {matches.length === 0 && <div className="lookup-hint" role="presentation">{isParty ? 'No matching parties.' : 'No matching products.'}</div>}
        {matches.map((record, index) => <div key={record.id} id={listId + '-' + index} role="option"
          aria-selected={active === index} onClick={() => choose(index)}>
          <strong>{record.name}</strong>
          <small>{isParty ? [record.gstin, record.city, record.state].filter(Boolean).join(' · ')
            : ['₹' + record.price, record.gst_rate + '% GST', record.hsn_code && 'HSN ' + record.hsn_code].filter(Boolean).join(' · ')}</small>
        </div>)}
        <div className="lookup-add" id={listId + '-' + matches.length} role="option" aria-selected={active === matches.length}
          onClick={() => choose(matches.length)}><Plus size={14} />Add {query.trim() ? '“' + query.trim() + '”' : isParty ? 'customer' : 'product or service'}</div>
      </div>, document.body)}
  </div>;
}
