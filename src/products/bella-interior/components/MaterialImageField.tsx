'use client';
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from 'react';

export function MaterialImage({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [failedSource, setFailedSource] = useState<string | null>(null);
  return src && failedSource !== src
    ? <img src={src} alt={alt} className={className} onError={() => setFailedSource(src)} />
    : <div className={`w-full h-full flex items-center justify-center bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 text-xs ${className}`}>{src ? 'Không tải được ảnh' : 'Chưa có ảnh'}</div>;
}

export function MaterialImageField({ file, onChange, disabled = false }: { file: File | null; onChange: (file: File | null) => void; disabled?: boolean }) {
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="space-y-2">
    <label className="block text-slate-700 dark:text-slate-300 font-semibold">
      Ảnh vật tư thực tế
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled}
        className="mt-2 block w-full text-xs file:mr-3 file:rounded-xl file:border file:border-slate-200 file:bg-slate-50 file:px-3 file:py-2 file:text-slate-700 disabled:opacity-50"
        onChange={event => {
          const next = event.target.files?.[0] ?? null;
          if (next && (!['image/jpeg', 'image/png', 'image/webp'].includes(next.type) || next.size > 4 * 1024 * 1024 || !next.size)) {
            setError('Chọn ảnh JPEG, PNG hoặc WebP, tối đa 4 MB.'); event.target.value = ''; onChange(null); return;
          }
          setError(''); onChange(next);
        }} />
    </label>
    <p className="text-xs text-slate-500">JPEG, PNG hoặc WebP • Tối đa 4 MB</p>
    {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
    {preview && <div className="flex items-start gap-3"><img src={preview} alt="Xem trước ảnh vật tư" className="h-28 w-40 rounded-xl object-contain bg-slate-100" /><button type="button" disabled={disabled} onClick={() => onChange(null)} className="text-xs underline">Bỏ chọn ảnh</button></div>}
  </div>;
}
