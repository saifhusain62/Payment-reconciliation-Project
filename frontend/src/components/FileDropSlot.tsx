import { CheckCircle2, FileText, UploadCloud, X } from 'lucide-react';
import { useRef, useState } from 'react';

interface FileDropSlotProps {
  label: string;
  hint: string;
  accept: string;
  file?: File;
  onSelect: (file?: File) => void;
}

export function FileDropSlot({ label, hint, accept, file, onSelect }: FileDropSlotProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) onSelect(dropped);
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      onClick={() => inputRef.current?.click()}
      className={`group relative rounded-lg border px-4 py-3.5 transition-colors cursor-pointer ${
        file
          ? 'border-[#1D4ED8]/40 bg-[#EFF6FF]/50'
          : dragging
            ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
            : 'border-dashed border-gray-300 bg-white hover:border-gray-400 hover:bg-gray-50/70'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => onSelect(e.target.files?.[0])}
      />

      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div
            className={`mt-0.5 rounded-md p-1.5 ${
              file ? 'bg-[#1D4ED8] text-white' : 'bg-gray-100 text-gray-500 group-hover:text-gray-700'
            }`}
          >
            {file ? <CheckCircle2 className="h-4 w-4" /> : <UploadCloud className="h-4 w-4" />}
          </div>
          <div className="min-w-0">
            <div className="text-sm font-medium text-gray-900">{label}</div>
            {file ? (
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#1D4ED8] font-mono truncate">
                <FileText className="h-3 w-3 shrink-0" />
                <span className="truncate">{file.name}</span>
                <span className="text-gray-400">({(file.size / 1024).toFixed(1)} KB)</span>
              </div>
            ) : (
              <div className="mt-0.5 text-xs text-gray-500">{hint}</div>
            )}
          </div>
        </div>

        {file && (
          <button
            type="button"
            aria-label={`Remove ${label}`}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(undefined);
              if (inputRef.current) inputRef.current.value = '';
            }}
            className="rounded p-1 text-gray-400 hover:bg-white hover:text-gray-700"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

