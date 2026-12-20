import { useEffect, useRef, useState } from 'react';
import { searchPlaces, type Place } from '../services';

export function PlaceSearch({
  placeholder = 'Search a place…',
  onPick,
  autoFocus,
  onCancel,
}: {
  placeholder?: string;
  onPick: (p: Place) => void;
  autoFocus?: boolean;
  onCancel?: () => void;
}) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Place[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      setErr('');
      return;
    }
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await searchPlaces(query, ctl.signal);
        setResults(r);
        setErr(r.length ? '' : 'No matches');
        setActive(0);
      } catch (e) {
        if (!ctl.signal.aborted) setErr('Search failed — check your connection');
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q]);

  const pick = (p: Place) => {
    onPick(p);
    setQ('');
    setResults([]);
  };

  return (
    <div className="place-search">
      <input
        ref={inputRef}
        value={q}
        placeholder={placeholder}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(results.length - 1, a + 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
          else if (e.key === 'Enter' && results[active]) pick(results[active]);
          else if (e.key === 'Escape') onCancel?.();
        }}
        onBlur={() => setTimeout(() => onCancel?.(), 200)}
      />
      {loading && <span className="spinner small" />}
      {(results.length > 0 || err) && (
        <ul className="place-results">
          {results.map((r, i) => (
            <li
              key={`${r.lng},${r.lat},${i}`}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(r);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <strong>{r.name}</strong>
              <span>{r.detail}</span>
            </li>
          ))}
          {err && <li className="muted">{err}</li>}
        </ul>
      )}
    </div>
  );
}
