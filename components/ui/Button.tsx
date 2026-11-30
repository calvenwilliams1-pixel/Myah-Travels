import React from "react";
import type { LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "danger" | "ghost" | "solid" | "subtle";
  size?: "sm" | "md" | "lg" | "touch";
  isLoading?: boolean;
  /** UI polish pass: leading lucide icon, always paired with the label. */
  icon?: LucideIcon;
}

export function Button({
  variant = "primary",
  size = "md",
  isLoading = false,
  icon,
  className = "",
  children,
  disabled,
  type,
  ...props
}: ButtonProps) {
  const baseStyles = "inline-flex items-center justify-center font-medium rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed";
  
  const variants = {
    primary: "bg-[var(--color-primary)] text-white hover:bg-[var(--color-primary-dark)] focus:ring-[var(--color-primary)]",
    secondary: "bg-white text-[var(--color-primary)] border border-[var(--color-primary)] hover:bg-[var(--color-primary)] hover:text-white focus:ring-[var(--color-primary)]",
    danger: "bg-red-600 text-white hover:bg-red-700 focus:ring-red-500",
    ghost: "bg-transparent text-gray-700 hover:bg-gray-100 focus:ring-gray-400 border border-gray-300",
    solid: "bg-gray-900 text-white hover:bg-gray-800 focus:ring-gray-700",
    // UI polish pass: quiet tinted action on the new tokens.
    subtle: "bg-black/[0.05] text-ui-text hover:bg-black/[0.08] focus:ring-primary",
  };
  
  const sizes = {
    sm: "px-3 py-1.5 text-sm",
    md: "px-4 py-2 text-base",
    lg: "px-6 py-3 text-lg",
    // UI polish pass: 44px touch target for the phone app.
    touch: "min-h-11 px-4 py-2.5 text-[15px] gap-2",
  };
  
  return (
    <button
      type={type ?? "button"}
      className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${className}`}
      disabled={disabled || isLoading}
      {...props}
    >
      {isLoading && (
        <svg className="animate-spin -ml-1 mr-2 h-4 w-4" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
      )}
      {!isLoading && icon && <Icon icon={icon} size={18} className="mr-2" />}
      {children}
    </button>
  );
}
