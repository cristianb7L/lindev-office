"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";

const OfficeSplash = dynamic(() => import("@/components/OfficeSplash"), { ssr: false });

export default function Home() {
  const router = useRouter();
  const [showSplash, setShowSplash] = useState(true);

  // Check if already connected — skip splash
  useEffect(() => {
    try {
      const { getConnection } = require("@/lib/storage");
      const conn = getConnection();
      if (conn) {
        setShowSplash(false);
        router.replace("/office");
      }
    } catch {
      // storage not available
    }

    // En entorno canario (Cloudflare Workers), ir directo a la oficina
    // sin requerir conexión a gateway local.
    if (typeof window !== "undefined" && window.location.hostname.endsWith(".workers.dev")) {
      setShowSplash(false);
      router.replace("/office");
    }
  }, [router]);

  const handleComplete = useCallback(() => {
    setShowSplash(false);
    router.replace("/pair");
  }, [router]);

  if (!showSplash) return null;

  return <OfficeSplash onComplete={handleComplete} />;
}
