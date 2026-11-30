'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export function Waveform({
  active = false,
  className,
}: {
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn('inline-flex h-5 items-center gap-1', className)}
      aria-hidden="true"
    >
      <span
        className={cn(
          'h-4 w-1 rounded-full bg-current transition-transform',
          active ? 'animate-wave [animation-delay:0ms]' : 'scale-y-50 opacity-75'
        )}
      />
      <span
        className={cn(
          'h-5 w-1 rounded-full bg-current transition-transform',
          active ? 'animate-wave [animation-delay:140ms]' : 'scale-y-75 opacity-85'
        )}
      />
      <span
        className={cn(
          'h-5 w-1 rounded-full bg-current transition-transform',
          active ? 'animate-wave [animation-delay:280ms]' : 'scale-y-100'
        )}
      />
      <span
        className={cn(
          'h-5 w-1 rounded-full bg-current transition-transform',
          active ? 'animate-wave [animation-delay:420ms]' : 'scale-y-75 opacity-85'
        )}
      />
      <span
        className={cn(
          'h-4 w-1 rounded-full bg-current transition-transform',
          active ? 'animate-wave [animation-delay:560ms]' : 'scale-y-50 opacity-75'
        )}
      />
    </span>
  );
}
