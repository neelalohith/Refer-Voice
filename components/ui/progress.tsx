'use client';

import * as React from 'react';
import * as ProgressPrimitive from '@radix-ui/react-progress';
import { cn } from '@/lib/utils';

function widthClassForPercent(value = 0): string {
  if (value <= 0) return 'w-0';
  if (value <= 17) return 'w-1/6';
  if (value <= 34) return 'w-2/6';
  if (value <= 50) return 'w-3/6';
  if (value <= 67) return 'w-4/6';
  if (value <= 84) return 'w-5/6';
  return 'w-full';
}

const Progress = React.forwardRef<
  React.ElementRef<typeof ProgressPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ProgressPrimitive.Root>
>(({ className, value = 0, ...props }, ref) => (
  <ProgressPrimitive.Root
    ref={ref}
    value={value}
    className={cn(
      'relative h-2 w-full overflow-hidden rounded-full bg-slate-200/90',
      className
    )}
    {...props}
  >
    <ProgressPrimitive.Indicator
      className={cn(
        'h-full rounded-full bg-blue-600 transition-all duration-300 ease-out',
        widthClassForPercent(value ?? 0)
      )}
    />
  </ProgressPrimitive.Root>
));
Progress.displayName = ProgressPrimitive.Root.displayName;

export { Progress };
