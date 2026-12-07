"use client";

import { useState } from "react";
import { resizeImage } from "@/lib/image";
import { PersistentLRUCache } from "@/lib/persistent-lru-cache";
import { createRevision, pdfEvidenceText, uploadedSource, type OriginalResume } from "@/lib/resume-source";

type FileParserProps = {
  setText: (text: string, source?: OriginalResume) => void;
  onUploadStart?: () => void;
  setError: (error: string) => void;
  cacheType: "resume" | "jd";
};

const resumeImageCache = new PersistentLRUCache<string, string>(
  "resume-image-cache",
  6,
);
const jdImageCache = new PersistentLRUCache<string, string>(
  "jd-image-cache",
  4,
);

const caches = {
  resume: resumeImageCache,
  jd: jdImageCache,
};

function generateFileKey(file: File): string {
  return `${file.name}-${file.size}-${file.lastModified}`;
}

export function useFileParser({
  setText: publishText,
  onUploadStart,
  setError,
  cacheType,
}: FileParserProps) {
  const [file, setFile] = useState<File | null>(null);
  const [isParsing, setIsParsing] = useState(false);

  const [uploads] = useState(createRevision);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    const revision = uploads.next();
    const current = () => uploads.isCurrent(revision);
    const setText = (text: string, source?: OriginalResume) => {
      if (current()) publishText(text, source);
    };
    onUploadStart?.();
    setFile(file);
    setError("");
    setIsParsing(true);

    try {
      if (file.type === "text/plain") {
        const text = await file.text();
        setText(text, cacheType === "resume" ? uploadedSource("txt", text) : undefined);
      } else if (file.type === "application/pdf") {
        try {
          setText(`[PDF: ${file.name}] - Parsing, please wait...`);
          const arrayBuffer = await file.arrayBuffer();
          const pdfjsLib = await import("pdfjs-dist/webpack");

          const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
          let fullText = "";
          const originalPages: string[] = [];

          for (let i = 1; i <= pdf.numPages; i++) {
            if (!current()) return;
            const page = await pdf.getPage(i);
            const textContent = await page.getTextContent();
            if (cacheType === "resume") originalPages.push(pdfEvidenceText(textContent.items));
            const pageText = textContent.items
              .map((item: any) => ("str" in item ? item.str : ""))
              .join(" ");
            const annotations = await page.getAnnotations();
            const linkAnnotations = annotations.filter(
              (annotation: any) => annotation.subtype === "Link" && annotation.url,
            );
            let linksText = "";
            if (linkAnnotations.length > 0) {
              const urls = linkAnnotations.map((link: any) => link.url);
              linksText = "\n\nLinks on this page:\n- " + urls.join("\n- ");
            }
            fullText += pageText + linksText + "\n\n";
          }

          const trimmed = fullText.trim();
          setText(trimmed, cacheType === "resume" ? uploadedSource("pdf", originalPages.join("\n")) : undefined);
        } catch (pdfError) {
          if (!current()) return;
          console.error("[v0] PDF parsing error:", pdfError);
          setError("Failed to parse PDF. Please try pasting the text instead.");
          setText("");
        }
      } else if (file.type.startsWith("image/")) {
        const fileKey = generateFileKey(file);

        const primaryCache = caches[cacheType];
        const secondaryCache =
          cacheType === "resume" ? caches.jd : caches.resume;

        // 1. Check primary cache
        if (primaryCache.has(fileKey)) {
          setText(`[Image: ${file.name}] - Text restored from cache.`);
          const cachedText = primaryCache.get(fileKey)!;
          setText(cachedText, uploadedSource("image"));
          return;
        }

        // 2. Check secondary cache
        if (secondaryCache.has(fileKey)) {
          setText(`[Image: ${file.name}] - Text restored from other cache.`);
          const cachedText = secondaryCache.get(fileKey)!;

          // Promote to primary cache
          primaryCache.set(fileKey, cachedText);

          setText(cachedText, uploadedSource("image"));
          return;
        }

        setText(`[Image: ${file.name}] - Extracting text...`);

        try {
          const resizedDataUrl = await resizeImage(file);
          if (!current()) return;
          const [dataUrlInfo, base64Image] = resizedDataUrl.split(",");

          if (!dataUrlInfo || !base64Image) {
            throw new Error("Invalid data URL from image resizing");
          }

          const mimeTypeMatch = dataUrlInfo.match(/:(.*?);/);
          const mimeType = mimeTypeMatch ? mimeTypeMatch[1] : "image/jpeg";

          const response = await fetch("/api/parse-image", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              image: base64Image,
              mimeType: mimeType,
            }),
          });

          if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
          }

          const result = await response.json();
          if (!current()) return;

          if (result.text) {
            primaryCache.set(fileKey, result.text);
            setText(result.text, uploadedSource("image"));
          } else {
            throw new Error("No text found in image.");
          }
        } catch (imgError) {
          if (!current()) return;
          console.error("Image processing error:", imgError);
          setError(
            "Failed to process image. Please try pasting the text instead.",
          );
          setText("");
        }
      } else {
        setError("Unsupported file type. Please upload a TXT, PDF, or image.");
      }
    } catch {
      if (!current()) return;
      setError("Failed to read file. Please try pasting the text instead.");
      setText("");
    } finally {
      if (current()) setIsParsing(false);
    }
  };

  const reset = () => {
    uploads.next();
    setFile(null);
    setIsParsing(false);
  };

  return {
    file,
    isParsing,
    handleFileUpload,
    reset,
  };
}
