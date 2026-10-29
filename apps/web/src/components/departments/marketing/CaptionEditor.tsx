"use client";

import React, { useState } from "react";
import { Copy, Check, FileText, AlertCircle, Sparkles } from "lucide-react";
import { sanitizeNoHashtags } from "@/lib/marketing-storage";

interface CaptionEditorProps {
  value: string;
  onChange: (value: string) => void;
}

export default function CaptionEditor({ value, onChange }: CaptionEditorProps) {
  const [copied, setCopied] = useState(false);

  // Split or structure helper states
  const [hook, setHook] = useState("");
  const [body, setBody] = useState("");
  const [cta, setCta] = useState("");

  const handleCopy = async () => {
    try {
      const cleanText = sanitizeNoHashtags(value);
      await navigator.clipboard.writeText(cleanText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy caption:", err);
    }
  };

  const handleTextChange = (text: string) => {
    // Automatically sanitize and ensure zero hashtags
    const clean = sanitizeNoHashtags(text);
    onChange(clean);
  };

  const applyStructuredTemplate = () => {
    const structured = [
      hook || "¿Por qué la mayoría de agencias fallan al escalar agentes de IA?",
      "",
      body || "No es un problema de modelos, es un problema de arquitectura de software.\n\nCuando los agentes no tienen aislamiento por ramas ni memoria persistente, cometen errores repetitivos y consumen tokens innecesariamente.\n\nEn LinDev AI Studio desarrollamos una oficina virtual con 4 capas de memoria y aislamiento estricto por Git Worktrees.",
      "",
      cta || "Desliza para ver el diagrama completo o visita lindev.ai para explorar la arquitectura.",
    ].join("\n");

    onChange(sanitizeNoHashtags(structured));
  };

  const charCount = value.length;
  const wordCount = value.trim() ? value.trim().split(/\s+/).length : 0;

  return (
    <div className="rounded-xl border border-[#252552] bg-[#101026]/90 p-5 space-y-4 font-sans">
      <div className="flex items-center justify-between border-b border-[#252552] pb-3">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[#00C2FF]" />
          <h3 className="text-sm font-medium text-white uppercase tracking-wider font-mono">
            Editor de Caption (Sin Hashtags)
          </h3>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={applyStructuredTemplate}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[#7B2FFF]/40 bg-[#7B2FFF]/10 text-[#c4b5fd] text-xs hover:bg-[#7B2FFF]/20 transition-all"
            title="Cargar estructura recomendada de alto valor"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#00C2FF]" />
            <span>Plantilla de Estructura</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-gradient-to-r from-[#00C2FF] to-[#7B2FFF] text-white text-xs font-medium hover:opacity-95 transition-all shadow-md"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-white" />
                <span>¡Copiado!</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar Caption</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Brand Notice */}
      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#00C2FF]/10 border border-[#00C2FF]/20 text-[11px] text-[#a5a5cf]">
        <AlertCircle className="w-3.5 h-3.5 text-[#00C2FF] shrink-0" />
        <span>
          <strong>Directriz Oficial:</strong> Cualquier hashtag (#) introducido se filtrará automáticamente. LinDev prioriza claridad técnica y posicionamiento por contenido.
        </span>
      </div>

      {/* Textarea */}
      <div className="space-y-1">
        <textarea
          rows={9}
          value={value}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder="Escribe el copy del carrusel aquí. Enfócate en el gancho, el desarrollo técnico y la llamada a la acción..."
          className="w-full rounded-lg border border-[#252552] bg-[#0E0E22] p-4 text-xs text-white placeholder-[#71719c] font-sans leading-relaxed focus:border-[#00C2FF] focus:outline-none"
        />
        <div className="flex items-center justify-between text-[11px] font-mono text-[#71719c] px-1">
          <span>{charCount} caracteres • {wordCount} palabras</span>
          <span className={charCount > 2200 ? "text-[#EF4444]" : "text-[#10B981]"}>
            {charCount} / 2,200 límite sugerido
          </span>
        </div>
      </div>
    </div>
  );
}
