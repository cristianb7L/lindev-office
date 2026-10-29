"use client";

import React from "react";

interface LinDevLogoProps {
  size?: "sm" | "md" | "lg" | "xl";
  showWordmark?: boolean;
  className?: string;
  badge?: string;
}

export function LinDevStar({ size = 32, className = "" }: { size?: number; className?: string }) {
  const gradientId = "lindev-star-gradient";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      style={{ filter: "drop-shadow(0 0 10px rgba(0, 194, 255, 0.35))" }}
    >
      <defs>
        <linearGradient id={gradientId} x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00C2FF" />
          <stop offset="100%" stopColor="#7B2FFF" />
        </linearGradient>
      </defs>
      <path
        d="M32 4 L36 28 L60 32 L36 36 L32 60 L28 36 L4 32 L28 28 Z"
        fill={`url(#${gradientId})`}
      />
    </svg>
  );
}

export default function LinDevLogo({
  size = "md",
  showWordmark = true,
  className = "",
  badge = "AI STUDIO",
}: LinDevLogoProps) {
  const starSizes = {
    sm: 22,
    md: 30,
    lg: 40,
    xl: 56,
  };

  const textSizes = {
    sm: "text-sm",
    md: "text-base",
    lg: "text-xl",
    xl: "text-3xl",
  };

  const badgeSizes = {
    sm: "text-[9px] px-1.5 py-0.2",
    md: "text-[10px] px-2 py-0.5",
    lg: "text-xs px-2.5 py-0.5",
    xl: "text-xs px-3 py-1",
  };

  return (
    <div className={`inline-flex items-center gap-3 select-none ${className}`}>
      <div className="relative flex items-center justify-center">
        <LinDevStar size={starSizes[size]} />
      </div>

      {showWordmark && (
        <div className="flex flex-col">
          <div className="flex items-center gap-2">
            <span
              className={`font-montserrat font-light text-white tracking-[0.28em] uppercase ${textSizes[size]}`}
              style={{
                fontFamily: "'Montserrat', sans-serif",
                fontWeight: 300,
                letterSpacing: "0.28em",
              }}
            >
              LINDEV
            </span>
            {badge && (
              <span
                className={`font-montserrat font-medium tracking-wider rounded border border-[#7B2FFF]/40 bg-[#7B2FFF]/10 text-[#00C2FF] uppercase ${badgeSizes[size]}`}
                style={{
                  letterSpacing: "0.15em",
                }}
              >
                {badge}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
