import React, {useState} from 'react';
import {Image as ImageIcon} from 'lucide-react';

interface SafeImageProps {
  src?: string;
  alt: string;
  fallbackText?: string;
  className?: string;
}

export const SafeImage: React.FC<SafeImageProps> = ({
  src,
  alt,
  fallbackText,
  className = 'w-full h-full object-cover',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    const initials = (fallbackText || alt)
      .split(' ')
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();

    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 select-none"
        aria-label={alt}
      >
        {initials ? (
          <span className="text-xs font-semibold tracking-tight">{initials}</span>
        ) : (
          <ImageIcon className="w-5 h-5" />
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
