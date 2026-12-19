import type { ComponentPropsWithoutRef } from 'react';
import { cn } from './cn';

export interface CardProps extends ComponentPropsWithoutRef<'div'> {
  subtle?: boolean;
}

export function Card({ subtle = false, className, ...props }: CardProps) {
  return (
    <div
      className={cn(
        'rounded-[var(--radius-card)] border border-line text-ink',
        subtle ? 'bg-panel-alt' : 'bg-panel',
        className,
      )}
      {...props}
    />
  );
}

export type CardHeaderProps = ComponentPropsWithoutRef<'div'>;

export function CardHeader({ className, ...props }: CardHeaderProps) {
  return <div className={cn('flex flex-col gap-1.5 p-6', className)} {...props} />;
}

export type CardTitleProps = ComponentPropsWithoutRef<'h3'>;

export function CardTitle({ className, ...props }: CardTitleProps) {
  return (
    <h3
      className={cn('text-[20px] leading-[28px] font-semibold tracking-tight text-ink', className)}
      {...props}
    />
  );
}

export type CardDescriptionProps = ComponentPropsWithoutRef<'p'>;

export function CardDescription({ className, ...props }: CardDescriptionProps) {
  return (
    <p
      className={cn('text-[14px] leading-[20px] text-ink-muted', className)}
      {...props}
    />
  );
}

export type CardContentProps = ComponentPropsWithoutRef<'div'>;

export function CardContent({ className, ...props }: CardContentProps) {
  return <div className={cn('px-6 pb-6', className)} {...props} />;
}

export type CardFooterProps = ComponentPropsWithoutRef<'div'>;

export function CardFooter({ className, ...props }: CardFooterProps) {
  return (
    <div
      className={cn('flex items-center gap-3 border-t border-line px-6 py-4', className)}
      {...props}
    />
  );
}
