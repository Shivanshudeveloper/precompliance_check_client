"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";

/**
 * iOS Pre‑Compliance Scanner — single page
 * - Drag & drop a .zip
 * - Uploads via multipart/form-data to: http://45.148.28.0:8080/api/v1/scan/upload
 * - Field name MUST be: project
 * - Renders a polished glassmorphism UI + dynamic checklist derived from API response
 */

const API_URL = "http://45.148.28.0:8080/api/v1/scan/upload";

// Guardrails (can be tuned)
const MAX_FILE_MB = 750;

type Severity = "CRITICAL" | "WARN" | "WARNING" | "INFO" | "PASS" | string;

type Finding = {
  source?: string;
  severity?: Severity;
  guideline?: string;
  title?: string;
  detail?: string;
  fix?: string;
  file?: string;
  line?: number;
  code?: string;
};

type Summary = {
  critical?: number;
  warns?: number;
  infos?: number;
  total?: number;
  passed?: boolean;
};

type ScanResponse = {
  app_name?: string;
  bundle_id?: string;
  detected_apis?: string[];
  elapsed?: string;
  findings?: Finding[];
  has_privacy_info?: boolean;
  ipa_path?: string;
  project_path?: string;
  summary?: Summary;
  tracking_sdks?: any;

  // Future-proof: allow additional keys
  [key: string]: any;
};

type TabKey = "overview" | "findings" | "checklist" | "json";

function cn(...xs: Array<string | false | null | undefined>) {
  return xs.filter(Boolean).join(" ");
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes)) return "-";
  const units = ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function safeUpper(s?: string) {
  return (s || "").toUpperCase();
}

function severityTone(sev?: Severity) {
  const s = safeUpper(String(sev));
  if (s === "CRITICAL") {
    return {
      label: "Critical",
      pill: "bg-blue-500/15 text-blue-50 ring-1 ring-blue-300/25",
      accent: "from-blue-500/25 to-blue-500/5",
      dot: "bg-blue-300",
    };
  }
  if (s === "WARN" || s === "WARNING") {
    return {
      label: "Warning",
      pill: "bg-sky-500/15 text-sky-50 ring-1 ring-sky-300/25",
      accent: "from-sky-500/25 to-sky-500/5",
      dot: "bg-sky-300",
    };
  }
  if (s === "INFO") {
    return {
      label: "Info",
      pill: "bg-cyan-500/15 text-cyan-50 ring-1 ring-cyan-300/25",
      accent: "from-cyan-500/25 to-cyan-500/5",
      dot: "bg-cyan-300",
    };
  }
  if (s === "PASS") {
    return {
      label: "Pass",
      pill: "bg-emerald-500/15 text-emerald-50 ring-1 ring-emerald-300/25",
      accent: "from-emerald-500/25 to-emerald-500/5",
      dot: "bg-emerald-300",
    };
  }
  return {
    label: sev || "Unknown",
    pill: "bg-white/10 text-white/80 ring-1 ring-white/15",
    accent: "from-white/10 to-white/5",
    dot: "bg-white/60",
  };
}

function guidelineUrl(_: string | undefined) {
  return "https://developer.apple.com/app-store/review/guidelines/";
}

const SCAN_COVERAGE = [
  { title: "Private API usage", tag: "§2.5.1", sev: "CRITICAL" },
  { title: "Hardcoded secrets / API keys", tag: "§1.6", sev: "CRITICAL" },
  { title: "External payment for digital goods", tag: "§3.1.1", sev: "CRITICAL" },
  { title: "Dynamic code execution", tag: "§2.5.2", sev: "CRITICAL" },
  { title: "Cryptocurrency mining", tag: "§3.1.5", sev: "CRITICAL" },
  { title: "Missing Sign in with Apple (social login)", tag: "§4.8", sev: "WARN" },
  { title: "Missing Restore Purchases (IAP)", tag: "§3.1.1", sev: "WARN" },
  { title: "Missing ATT for ad / tracking SDKs", tag: "§5.1.2", sev: "WARN" },
  { title: "Account creation without deletion option", tag: "§5.1.1", sev: "WARN" },
  { title: "Placeholder content in strings", tag: "§2.1", sev: "WARN" },
  { title: "References to competing platforms", tag: "§2.3", sev: "WARN" },
  { title: "Hardcoded IPv4 addresses", tag: "§2.5", sev: "WARN" },
  { title: "Insecure HTTP URLs", tag: "§1.6", sev: "WARN" },
  { title: "Vague Info.plist purpose strings", tag: "§5.1.1", sev: "WARN" },
  { title: "Expo config issues", tag: "§2.1", sev: "WARN" },
] as const;

function pickFirstZip(files?: FileList | null) {
  if (!files || files.length === 0) return null;
  return files[0] || null;
}

async function safeParseJson(res: Response) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

export default function PreComplianceScannerPage() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeTab, setActiveTab] = useState<TabKey>("findings");

  const [dragActive, setDragActive] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [hint, setHint] = useState<string>("");

  const [result, setResult] = useState<ScanResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [severityFilter, setSeverityFilter] = useState<"ALL" | "CRITICAL" | "WARN" | "INFO">("ALL");
  const [query, setQuery] = useState("");

  const canScan = !!file && !uploading;

  const resetAll = useCallback(() => {
    setFile(null);
    setResult(null);
    setError(null);
    setHint("");
    setQuery("");
    setSeverityFilter("ALL");
    setActiveTab("overview");
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const validateFile = useCallback((f: File) => {
    const nameOk = f.name.toLowerCase().endsWith(".zip");
    const sizeOk = f.size <= MAX_FILE_MB * 1024 * 1024;
    if (!nameOk) return `Only .zip files are allowed. You selected: ${f.name}`;
    if (!sizeOk) return `File too large. Max: ${MAX_FILE_MB} MB. Your file: ${formatBytes(f.size)}`;
    return null;
  }, []);

  const setSelectedFile = useCallback(
    (f: File | null) => {
      setError(null);
      setResult(null);
      if (!f) {
        setFile(null);
        return;
      }
      const v = validateFile(f);
      if (v) {
        setFile(null);
        setError(v);
        return;
      }
      setFile(f);
    },
    [validateFile]
  );

  const onBrowse = useCallback(() => {
    setError(null);
    fileInputRef.current?.click();
  }, []);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDragActive(false);
      const f = e.dataTransfer.files?.[0];
      if (f) setSelectedFile(f);
    },
    [setSelectedFile]
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  }, []);

  const onDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  }, []);

  const onFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const f = pickFirstZip(e.target.files);
      setSelectedFile(f);
    },
    [setSelectedFile]
  );

  const upload = useCallback(async () => {
    if (!file || uploading) return;

    setUploading(true);
    setError(null);
    setResult(null);
    setHint("Preparing upload…");

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 1000 * 60 * 8); // 8 min

    try {
      const form = new FormData();
      form.append("project", file);

      setHint("Uploading ZIP & scanning…");

      const res = await fetch(API_URL, {
        method: "POST",
        body: form,
        signal: controller.signal,
      });

      const data = await safeParseJson(res);

      if (!res.ok) {
        const message =
          (data && (data.message || data.error || data.detail)) ||
          (typeof data?.raw === "string" ? data.raw : null) ||
          `Upload failed (${res.status} ${res.statusText})`;
        throw new Error(message);
      }

      const normalized: ScanResponse = (data?.data ?? data) as ScanResponse;
      setResult(normalized);
      setActiveTab("findings");
      setHint("");
    } catch (err: any) {
      const msg =
        err?.name === "AbortError"
          ? "Request timed out. Large projects can take longer — try again or upload a smaller ZIP."
          : err?.message || "Upload failed.";
      setError(msg);
      setHint("");
    } finally {
      window.clearTimeout(timeout);
      setUploading(false);
    }
  }, [file, uploading]);

  const summary = result?.summary;

  const filteredFindings = useMemo(() => {
    const list = (result?.findings || []) as Finding[];
    const q = query.trim().toLowerCase();

    return list
      .filter((f) => {
        if (severityFilter === "ALL") return true;
        const s = safeUpper(String(f.severity));
        if (severityFilter === "WARN") return s === "WARN" || s === "WARNING";
        return s === severityFilter;
      })
      .filter((f) => {
        if (!q) return true;
        const hay = [
          f.source,
          f.severity,
          f.guideline,
          f.title,
          f.detail,
          f.fix,
          f.file,
          typeof f.line === "number" ? String(f.line) : "",
          f.code,
        ]
          .filter(Boolean)
          .join("\n")
          .toLowerCase();
        return hay.includes(q);
      });
  }, [result, severityFilter, query]);

  const severityCounts = useMemo(() => {
    const list = (result?.findings || []) as Finding[];
    let critical = 0,
      warn = 0,
      info = 0;
    for (const f of list) {
      const s = safeUpper(String(f.severity));
      if (s === "CRITICAL") critical++;
      else if (s === "WARN" || s === "WARNING") warn++;
      else if (s === "INFO") info++;
    }
    const total = list.length;
    return { critical, warn, info, total };
  }, [result]);

  const progressBars = useMemo(() => {
    const total = Math.max(1, severityCounts.total);
    return {
      criticalPct: Math.round((severityCounts.critical / total) * 100),
      warnPct: Math.round((severityCounts.warn / total) * 100),
      infoPct: Math.round((severityCounts.info / total) * 100),
    };
  }, [severityCounts]);

  const dynamicChecklist = useMemo(() => {
    if (!result) return [] as Array<{
      title: string;
      status: "pass" | "warn" | "fail";
      description?: string;
      action?: string;
    }>;

    const items: Array<{
      title: string;
      status: "pass" | "warn" | "fail";
      description?: string;
      action?: string;
    }> = [];

    // Privacy manifest
    if (result.has_privacy_info === true) {
      items.push({
        title: "Privacy manifest found (PrivacyInfo.xcprivacy)",
        status: "pass",
        description: "Your project includes a Privacy Manifest file.",
      });
    } else if (result.has_privacy_info === false) {
      items.push({
        title: "Privacy manifest missing (PrivacyInfo.xcprivacy)",
        status: "fail",
        description: "Privacy manifests are required for apps using Required Reason APIs.",
        action: "Add PrivacyInfo.xcprivacy and declare required reasons.",
      });
    } else {
      items.push({
        title: "Privacy manifest (PrivacyInfo.xcprivacy)",
        status: "warn",
        description: "Scanner did not report whether a Privacy Manifest exists.",
      });
    }

    // Required reason APIs
    const apis = Array.isArray(result.detected_apis) ? result.detected_apis : [];
    if (apis.length === 0) {
      items.push({
        title: "Required Reason API usage",
        status: "pass",
        description: "No required-reason API categories were detected.",
      });
    } else {
      const missingPrivacy = result.has_privacy_info === false;
      items.push({
        title: "Required Reason APIs detected",
        status: missingPrivacy ? "fail" : "warn",
        description: `Detected categories: ${apis.join(", ")}.`,
        action: missingPrivacy
          ? "Add PrivacyInfo.xcprivacy and declare reasons for each category."
          : "Verify Privacy Manifest includes reasons for all detected categories.",
      });
    }

    // Tracking SDKs
    const tracking = result.tracking_sdks;
    if (tracking == null) {
      items.push({
        title: "Tracking SDKs",
        status: "warn",
        description: "No tracking SDK data reported (may be none, or not scanned).",
      });
    } else {
      const isEmptyArray = Array.isArray(tracking) && tracking.length === 0;
      items.push({
        title: "Tracking SDKs",
        status: isEmptyArray ? "pass" : "warn",
        description: isEmptyArray
          ? "No tracking SDKs detected."
          : "Tracking SDKs were reported — ensure ATT prompt and privacy disclosures are correct.",
        action: isEmptyArray ? undefined : "If you track users, implement ATT (AppTrackingTransparency) and update disclosures.",
      });
    }

    // Overall outcome
    if (typeof summary?.passed === "boolean") {
      items.push({
        title: summary.passed ? "Overall scan status: PASSED" : "Overall scan status: NEEDS FIXES",
        status: summary.passed ? "pass" : "warn",
        description: summary.passed
          ? "No blocking issues were detected by this scanner."
          : "Resolve critical items to reduce rejection risk.",
      });
    }

    // Add any extra top-level flags if they exist
    if (typeof result.ipa_path === "string" && result.ipa_path.length > 0) {
      items.push({
        title: "IPA artifact detected",
        status: "pass",
        description: "Scanner produced an IPA path (build artifact identified).",
      });
    }

    return items;
  }, [result, summary?.passed]);

  return (
    <div className="min-h-screen w-full bg-[#050815] text-white relative overflow-hidden">
      {/* Aurora background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-44 -left-44 h-[520px] w-[520px] rounded-full bg-blue-600/25 blur-3xl" />
        <div className="absolute top-10 -right-36 h-[520px] w-[520px] rounded-full bg-sky-500/20 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-[520px] w-[520px] rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute inset-0 opacity-[0.25] bg-[linear-gradient(to_right,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.06)_1px,transparent_1px)] bg-[size:64px_64px]" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(59,130,246,0.18),transparent_55%),radial-gradient(ellipse_at_bottom,rgba(14,165,233,0.12),transparent_55%)]" />
      </div>

      <div className="relative mx-auto max-w-4xl px-4 py-12 sm:py-16">
        {/* Header */}
        <header className="text-center mb-12">
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight mb-3">
            iOS Pre‑Compliance Scanner
          </h1>
          <p className="text-lg text-white/70 max-w-2xl mx-auto">
            Upload your iOS build ZIP to get a comprehensive pre-compliance checklist
          </p>
        </header>

        {/* Centered Drag & Drop Area */}
        <div className="mb-12">
          <div
            onDrop={onDrop}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onClick={onBrowse}
            className={cn(
              "relative mx-auto max-w-2xl rounded-3xl border-2 border-dashed transition-all cursor-pointer",
              "bg-gradient-to-b from-white/10 to-white/5 backdrop-blur-xl",
              dragActive ? "border-blue-400/70 scale-[1.02]" : "border-white/20",
              "p-12 sm:p-16"
            )}
          >
            <input ref={fileInputRef} type="file" accept=".zip" onChange={onFileChange} className="hidden" />

            <div className="flex flex-col items-center text-center gap-4">
              <div className="h-20 w-20 rounded-2xl bg-gradient-to-b from-blue-400/25 to-sky-300/10 ring-2 ring-white/15 flex items-center justify-center backdrop-blur mb-2">
                <UploadIcon />
              </div>

              <div>
                <p className="text-xl sm:text-2xl font-semibold mb-2">
                  {file ? file.name : "Drag & drop your ZIP file"}
                </p>
                <p className="text-sm text-white/60">
                  {file ? formatBytes(file.size) : "or click to browse"}
                </p>
              </div>

              {file && (
                <div className="mt-4 flex gap-3">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      upload();
                    }}
                    disabled={!canScan}
                    className={cn(
                      "px-6 py-3 rounded-xl font-medium",
                      "bg-gradient-to-b from-blue-500 to-blue-600",
                      "hover:from-blue-400 hover:to-blue-600",
                      "shadow-[0_12px_36px_-18px_rgba(59,130,246,0.9)]",
                      "transition",
                      !canScan && "opacity-60 cursor-not-allowed"
                    )}
                  >
                    {uploading ? "Scanning…" : "Upload & Scan"}
                  </button>

                  {(file || result || error) && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        resetAll();
                      }}
                      disabled={uploading}
                      className={cn(
                        "px-6 py-3 rounded-xl font-medium",
                        "bg-white/10 hover:bg-white/15",
                        "ring-1 ring-white/15",
                        "transition",
                        uploading && "opacity-60 cursor-not-allowed"
                      )}
                    >
                      Reset
                    </button>
                  )}
                </div>
              )}

              {!file && (
                <p className="mt-4 text-xs text-white/50">
                  Maximum file size: {MAX_FILE_MB}MB • Field name: <span className="font-mono">project</span>
                </p>
              )}
            </div>

            {/* Corner glow */}
            <div className="pointer-events-none absolute inset-0 rounded-3xl opacity-60 [mask-image:radial-gradient(400px_300px_at_50%_50%,black,transparent)] bg-blue-500/20" />
          </div>

          {/* Status messages */}
          {hint && (
            <div className="mt-4 mx-auto max-w-2xl">
              <div className="rounded-xl bg-blue-500/10 ring-1 ring-blue-300/20 px-4 py-3 flex items-center gap-3">
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-blue-300 animate-pulse" />
                <p className="text-sm text-blue-50/90">{hint}</p>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 mx-auto max-w-2xl">
              <div className="rounded-xl bg-red-500/10 ring-1 ring-red-300/20 px-4 py-3">
                <p className="text-sm text-red-50/95 font-medium">Upload error</p>
                <p className="mt-1 text-sm text-white/75">{error}</p>
              </div>
            </div>
          )}
        </div>

        {/* Results Section */}
        {result && (
          <div className="space-y-8">
            {/* Summary Card */}
            <div className="rounded-3xl bg-white/10 ring-1 ring-white/15 shadow-[0_24px_80px_-40px_rgba(0,0,0,0.7)] backdrop-blur-xl overflow-hidden">
              <div className="p-6 sm:p-8">
                {/* App Name Section */}
                <div className="mb-8">
                  <h2 className="text-2xl font-bold mb-2">{result.app_name || "Unnamed App"}</h2>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    {result.bundle_id && <Chip label={result.bundle_id} mono />}
                    {result.elapsed && <Chip label={result.elapsed} tone="blue" />}
                    {typeof summary?.passed === "boolean" && (
                      <Chip
                        label={summary.passed ? "PASSED" : "NEEDS FIXES"}
                        tone={summary.passed ? "green" : "blue"}
                      />
                    )}
                  </div>
                  <p className="text-sm text-white/65">
                    {result.has_privacy_info
                      ? "Privacy manifest detected."
                      : "Privacy manifest not found — add PrivacyInfo.xcprivacy to reduce rejection risk."}
                  </p>
                </div>

                {/* Stat Cards - Centered and Full Width */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
                  <StatCard 
                    label="Critical" 
                    value={String(summary?.critical ?? severityCounts.critical ?? 0)} 
                    tone="critical"
                  />
                  <StatCard 
                    label="Warnings" 
                    value={String(summary?.warns ?? severityCounts.warn ?? 0)} 
                    tone="warn"
                  />
                  <StatCard 
                    label="Info" 
                    value={String(summary?.infos ?? severityCounts.info ?? 0)} 
                    tone="info"
                  />
                  <StatCard 
                    label="Total" 
                    value={String(summary?.total ?? severityCounts.total ?? 0)} 
                    tone="total"
                  />
                </div>

                {/* Severity distribution */}
                <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-4">
                  <div className="flex items-center justify-between gap-3 mb-3">
                    <p className="text-xs uppercase tracking-wider text-white/55">Finding distribution</p>
                    <p className="text-xs text-white/55">{severityCounts.total} total</p>
                  </div>
                  <div className="space-y-2">
                    <BarRow label="Critical" pct={progressBars.criticalPct} tone="critical" />
                    <BarRow label="Warnings" pct={progressBars.warnPct} tone="warn" />
                    <BarRow label="Info" pct={progressBars.infoPct} tone="info" />
                  </div>
                </div>

                {/* Required reason APIs */}
                {Array.isArray(result.detected_apis) && result.detected_apis.length > 0 && (
                  <div className="mt-6">
                    <p className="text-xs uppercase tracking-wider text-white/55 mb-2">Detected required reason APIs</p>
                    <div className="flex flex-wrap gap-2">
                      {result.detected_apis.map((api: string) => (
                        <Chip key={api} label={api} tone="blue" />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Tabs */}
            <div className="rounded-3xl bg-white/10 ring-1 ring-white/15 shadow-[0_24px_80px_-40px_rgba(0,0,0,0.7)] backdrop-blur-xl overflow-hidden">
              <div className="p-6 sm:p-8">
                <div className="flex flex-wrap gap-2 mb-6">
                  <TabButton active={activeTab === "overview"} onClick={() => setActiveTab("overview")}>
                    Overview
                  </TabButton>
                  <TabButton active={activeTab === "findings"} onClick={() => setActiveTab("findings")}>
                    Findings
                  </TabButton>
                  <TabButton active={activeTab === "checklist"} onClick={() => setActiveTab("checklist")}>
                    Checklist
                  </TabButton>
                  <TabButton active={activeTab === "json"} onClick={() => setActiveTab("json")}>
                    JSON for AI
                  </TabButton>
                </div>

                {/* Tab panels */}
                {activeTab === "overview" && (
                  <div className="space-y-6">
                    {/* Quick Stats Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="rounded-2xl bg-gradient-to-br from-blue-500/10 to-blue-600/5 ring-1 ring-blue-400/20 p-5">
                        <div className="flex items-center justify-between mb-3">
                          <p className="text-xs uppercase tracking-wider text-blue-200/80">Scan Status</p>
                          <div className="h-8 w-8 rounded-lg bg-blue-500/20 flex items-center justify-center">
                            <CheckIcon />
                          </div>
                        </div>
                        <p className="text-2xl font-bold text-blue-50">
                          {typeof summary?.passed === "boolean" 
                            ? (summary.passed ? "PASSED" : "NEEDS FIXES")
                            : "SCANNED"}
                        </p>
                        <p className="text-sm text-blue-100/70 mt-1">
                          {result.elapsed ? `Completed in ${result.elapsed}` : "Scan completed"}
                        </p>
                      </div>

                      <div className="rounded-2xl bg-gradient-to-br from-emerald-500/10 to-emerald-600/5 ring-1 ring-emerald-400/20 p-5">
                        <div className="flex items-center justify-between mb-3">
                          <p className="text-xs uppercase tracking-wider text-emerald-200/80">Privacy Manifest</p>
                          <div className="h-8 w-8 rounded-lg bg-emerald-500/20 flex items-center justify-center">
                            <ShieldIcon />
                          </div>
                        </div>
                        <p className="text-2xl font-bold text-emerald-50">
                          {result.has_privacy_info ? "FOUND" : "MISSING"}
                        </p>
                        <p className="text-sm text-emerald-100/70 mt-1">
                          {result.has_privacy_info 
                            ? "PrivacyInfo.xcprivacy detected"
                            : "Add PrivacyInfo.xcprivacy"}
                        </p>
                      </div>

                      <div className="rounded-2xl bg-gradient-to-br from-purple-500/10 to-purple-600/5 ring-1 ring-purple-400/20 p-5">
                        <div className="flex items-center justify-between mb-3">
                          <p className="text-xs uppercase tracking-wider text-purple-200/80">Required APIs</p>
                          <div className="h-8 w-8 rounded-lg bg-purple-500/20 flex items-center justify-center">
                            <SparkIcon />
                          </div>
                        </div>
                        <p className="text-2xl font-bold text-purple-50">
                          {Array.isArray(result.detected_apis) ? result.detected_apis.length : 0}
                        </p>
                        <p className="text-sm text-purple-100/70 mt-1">
                          {Array.isArray(result.detected_apis) && result.detected_apis.length > 0
                            ? "API categories detected"
                            : "No APIs detected"}
                        </p>
                      </div>
                    </div>

                    {/* Project Information */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-5">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="h-10 w-10 rounded-xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center">
                            <FolderIcon />
                          </div>
                          <div>
                            <p className="text-xs uppercase tracking-wider text-white/55">Project Information</p>
                            <h3 className="text-lg font-semibold mt-0.5">Paths & Details</h3>
                          </div>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <p className="text-xs text-white/55 mb-1">App Name</p>
                            <p className="text-sm font-medium text-white/90">{result.app_name || "—"}</p>
                          </div>
                          {result.bundle_id && (
                            <div>
                              <p className="text-xs text-white/55 mb-1">Bundle ID</p>
                              <p className="text-sm font-mono text-white/90">{result.bundle_id}</p>
                            </div>
                          )}
                          <div>
                            <p className="text-xs text-white/55 mb-1">Project Path</p>
                            <p className="text-sm font-mono text-white/70 break-all">{result.project_path || "—"}</p>
                          </div>
                          {result.ipa_path && (
                            <div>
                              <p className="text-xs text-white/55 mb-1">IPA Path</p>
                              <p className="text-sm font-mono text-white/70 break-all">{result.ipa_path}</p>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-5">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="h-10 w-10 rounded-xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center">
                            <SparkIcon />
                          </div>
                          <div>
                            <p className="text-xs uppercase tracking-wider text-white/55">Recommended Actions</p>
                            <h3 className="text-lg font-semibold mt-0.5">Priority Fixes</h3>
                          </div>
                        </div>
                        <ul className="space-y-3">
                          {(summary?.critical ?? severityCounts.critical ?? 0) > 0 && (
                            <li className="flex items-start gap-3 p-3 rounded-xl bg-blue-500/10 ring-1 ring-blue-400/20">
                              <span className="mt-0.5 h-2 w-2 rounded-full bg-blue-400 flex-shrink-0" />
                              <div>
                                <p className="text-sm font-medium text-white/90">
                                  Fix <span className="text-blue-300 font-bold">{summary?.critical ?? severityCounts.critical ?? 0}</span> CRITICAL finding{(summary?.critical ?? severityCounts.critical ?? 0) !== 1 ? 's' : ''}
                                </p>
                                <p className="text-xs text-white/60 mt-1">These are blocking issues that must be resolved</p>
                              </div>
                            </li>
                          )}
                          {!result.has_privacy_info && (
                            <li className="flex items-start gap-3 p-3 rounded-xl bg-sky-500/10 ring-1 ring-sky-400/20">
                              <span className="mt-0.5 h-2 w-2 rounded-full bg-sky-400 flex-shrink-0" />
                              <div>
                                <p className="text-sm font-medium text-white/90">
                                  Add Privacy Manifest
                                </p>
                                <p className="text-xs text-white/60 mt-1">
                                  Create <span className="font-mono text-white/80">PrivacyInfo.xcprivacy</span> and declare required reasons
                                </p>
                              </div>
                            </li>
                          )}
                          {Array.isArray(result.detected_apis) && result.detected_apis.length > 0 && (
                            <li className="flex items-start gap-3 p-3 rounded-xl bg-cyan-500/10 ring-1 ring-cyan-400/20">
                              <span className="mt-0.5 h-2 w-2 rounded-full bg-cyan-400 flex-shrink-0" />
                              <div>
                                <p className="text-sm font-medium text-white/90">
                                  Declare Required Reason APIs
                                </p>
                                <p className="text-xs text-white/60 mt-1">
                                  Ensure all detected APIs are properly declared in Privacy Manifest
                                </p>
                              </div>
                            </li>
                          )}
                          {(summary?.critical ?? severityCounts.critical ?? 0) === 0 && result.has_privacy_info && (
                            <li className="flex items-start gap-3 p-3 rounded-xl bg-emerald-500/10 ring-1 ring-emerald-400/20">
                              <span className="mt-0.5 h-2 w-2 rounded-full bg-emerald-400 flex-shrink-0" />
                              <div>
                                <p className="text-sm font-medium text-white/90">
                                  Looking Good!
                                </p>
                                <p className="text-xs text-white/60 mt-1">
                                  No critical issues found. Review warnings for best practices.
                                </p>
                              </div>
                            </li>
                          )}
                        </ul>
                      </div>
                    </div>

                    {/* Detected APIs Section */}
                    {Array.isArray(result.detected_apis) && result.detected_apis.length > 0 && (
                      <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-5">
                        <div className="flex items-center gap-3 mb-4">
                          <div className="h-10 w-10 rounded-xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center">
                            <ShieldIcon />
                          </div>
                          <div>
                            <p className="text-xs uppercase tracking-wider text-white/55">Required Reason APIs</p>
                            <h3 className="text-lg font-semibold mt-0.5">Detected API Categories</h3>
                            <p className="text-sm text-white/60 mt-1">
                              These APIs require declaration in your Privacy Manifest
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {result.detected_apis.map((api: string) => (
                            <span
                              key={api}
                              className="px-4 py-2 rounded-xl bg-blue-500/15 ring-1 ring-blue-400/25 text-blue-50 text-sm font-medium"
                            >
                              {api}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === "findings" && (
                  <div>
                    <div className="flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between mb-4">
                      <div className="flex flex-wrap gap-2">
                        <FilterPill active={severityFilter === "ALL"} onClick={() => setSeverityFilter("ALL")} label="All" />
                        <FilterPill
                          active={severityFilter === "CRITICAL"}
                          onClick={() => setSeverityFilter("CRITICAL")}
                          label="Critical"
                        />
                        <FilterPill active={severityFilter === "WARN"} onClick={() => setSeverityFilter("WARN")} label="Warnings" />
                        <FilterPill active={severityFilter === "INFO"} onClick={() => setSeverityFilter("INFO")} label="Info" />
                      </div>

                      <div className="w-full sm:w-[360px]">
                        <div className="rounded-xl bg-black/25 ring-1 ring-white/10 px-3 py-2 flex items-center gap-2">
                          <SearchIcon />
                          <input
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search findings…"
                            className="w-full bg-transparent outline-none text-sm placeholder:text-white/40"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="space-y-3">
                      {filteredFindings.length === 0 ? (
                        <EmptyState />
                      ) : (
                        filteredFindings.map((f, idx) => <FindingCard key={`${idx}-${f.title || "finding"}`} finding={f} />)
                      )}
                    </div>
                  </div>
                )}

                {activeTab === "checklist" && (
                  <div className="space-y-4">
                    {/* Dynamic checklist from response */}
                    <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-5">
                      <div className="flex items-start justify-between gap-3 mb-4">
                        <div>
                          <p className="text-xs uppercase tracking-wider text-white/55">Pre‑compliance checklist</p>
                          <h3 className="mt-1 text-lg font-semibold">Your project checklist</h3>
                        </div>
                        <div className="h-11 w-11 rounded-2xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center">
                          <CheckIcon />
                        </div>
                      </div>

                      <div className="space-y-2">
                        {dynamicChecklist.map((item) => (
                          <ChecklistRow key={item.title} item={item} />
                        ))}
                      </div>
                    </div>

                    {/* Static coverage list */}
                    <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-5">
                      <div className="flex items-start justify-between gap-3 mb-4">
                        <div>
                          <p className="text-xs uppercase tracking-wider text-white/55">Scanner coverage</p>
                          <h3 className="mt-1 text-lg font-semibold">What we scan for</h3>
                          <p className="mt-1 text-sm text-white/65">These checks are always applied regardless of project type.</p>
                        </div>
                        <div className="h-11 w-11 rounded-2xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center">
                          <ShieldIcon />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {SCAN_COVERAGE.map((item) => (
                          <CoverageCard key={item.title} item={item} />
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === "json" && (
                  <div className="rounded-2xl bg-black/30 ring-1 ring-white/10 p-4 overflow-auto">
                    <pre className="text-xs text-white/80 whitespace-pre-wrap leading-relaxed">
                      {JSON.stringify(result, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function StatCard({ label, value, tone }: { label: string; value: string; tone?: "critical" | "warn" | "info" | "total" }) {
  const toneStyles = {
    critical: "bg-gradient-to-br from-blue-500/20 to-blue-600/10 ring-blue-400/30 text-blue-50",
    warn: "bg-gradient-to-br from-sky-500/20 to-sky-600/10 ring-sky-400/30 text-sky-50",
    info: "bg-gradient-to-br from-cyan-500/20 to-cyan-600/10 ring-cyan-400/30 text-cyan-50",
    total: "bg-gradient-to-br from-white/15 to-white/5 ring-white/20 text-white",
  };

  const defaultStyle = "bg-gradient-to-br from-white/15 to-white/5 ring-white/20 text-white";
  const style = tone ? toneStyles[tone] : defaultStyle;

  return (
    <div className={cn(
      "rounded-2xl ring-2 backdrop-blur-xl p-6 text-center transition-all hover:scale-105",
      style
    )}>
      <p className="text-xs uppercase tracking-wider opacity-80 mb-2">{label}</p>
      <p className="text-4xl sm:text-5xl font-bold">{value}</p>
    </div>
  );
}

function Chip({
  label,
  mono,
  tone,
}: {
  label: string;
  mono?: boolean;
  tone?: "blue" | "green";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs ring-1 backdrop-blur",
        mono ? "font-mono" : "font-medium",
        tone === "green"
          ? "bg-emerald-500/15 ring-emerald-300/20 text-emerald-50/90"
          : tone === "blue"
          ? "bg-blue-500/15 ring-blue-300/20 text-blue-50/90"
          : "bg-white/10 ring-white/15 text-white/80"
      )}
    >
      {label}
    </span>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full px-4 py-2 text-sm font-medium transition ring-1 backdrop-blur",
        active
          ? "bg-blue-500/25 ring-blue-300/30 text-blue-50"
          : "bg-white/10 ring-white/15 text-white/75 hover:text-white/90 hover:bg-white/15"
      )}
    >
      {children}
    </button>
  );
}

function FilterPill({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "rounded-full px-3 py-1.5 text-xs font-medium transition ring-1 backdrop-blur",
        active
          ? "bg-blue-500/25 ring-blue-300/30 text-blue-50"
          : "bg-white/10 ring-white/15 text-white/75 hover:text-white/90 hover:bg-white/15"
      )}
    >
      {label}
    </button>
  );
}

function EmptyState() {
  return (
    <div className="rounded-2xl bg-black/25 ring-1 ring-white/10 p-6 text-center">
      <p className="text-sm font-medium text-white/90">No findings match your filters</p>
      <p className="mt-1 text-sm text-white/65">Try clearing the search or selecting "All".</p>
    </div>
  );
}

function FindingCard({ finding }: { finding: Finding }) {
  const tone = severityTone(finding.severity);
  const gUrl = guidelineUrl(finding.guideline);

  return (
    <div className="rounded-2xl bg-gradient-to-b from-white/8 to-white/5 ring-1 ring-white/12 overflow-hidden">
      <div className={cn("p-4 sm:p-5", "bg-gradient-to-b", tone.accent)}>
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("inline-flex items-center rounded-full px-2 py-1 text-xs font-medium", tone.pill)}>
                <span className={cn("mr-1.5 inline-block h-1.5 w-1.5 rounded-full", tone.dot)} />
                {tone.label}
              </span>

              {finding.guideline && (
                <a
                  href={gUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs rounded-full bg-white/10 ring-1 ring-white/15 px-2 py-1 text-white/80 hover:bg-white/15"
                  title="Open Apple App Review Guidelines"
                >
                  Guideline {finding.guideline}
                </a>
              )}

              {finding.source && <Chip label={finding.source} />}
            </div>

            <h4 className="mt-2 text-base sm:text-lg font-semibold text-white/92 truncate">
              {finding.title || "Finding"}
            </h4>

            {finding.detail && <p className="mt-2 text-sm text-white/75">{finding.detail}</p>}
          </div>

          {(finding.file || typeof finding.line === "number") && (
            <div className="shrink-0 rounded-xl bg-white/10 ring-1 ring-white/15 px-3 py-2">
              <p className="text-[11px] uppercase tracking-wider text-white/55">Location</p>
              <p className="text-xs font-mono text-white/80 max-w-[320px] truncate">
                {finding.file || "—"}
                {typeof finding.line === "number" ? `:${finding.line}` : ""}
              </p>
            </div>
          )}
        </div>

        {finding.fix && (
          <div className="mt-4 rounded-xl bg-blue-500/10 ring-1 ring-blue-300/20 p-3">
            <p className="text-[11px] uppercase tracking-wider text-blue-50/80">Suggested fix</p>
            <p className="mt-1 text-sm text-white/82">{finding.fix}</p>
          </div>
        )}

        {finding.code && (
          <details className="mt-4">
            <summary className="cursor-pointer text-sm text-blue-200/80 hover:text-blue-200">Show code context</summary>
            <div className="mt-3 rounded-xl bg-black/30 ring-1 ring-white/10 p-3 overflow-auto">
              <pre className="text-xs text-white/80 whitespace-pre-wrap leading-relaxed">{finding.code}</pre>
            </div>
          </details>
        )}
      </div>
    </div>
  );
}

function InfoCard({
  title,
  subtitle,
  icon,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl bg-black/20 ring-1 ring-white/10 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wider text-white/55">{title}</p>
          {subtitle && <p className="mt-1 text-sm text-white/60">{subtitle}</p>}
        </div>
        {icon && <div className="h-10 w-10 rounded-2xl bg-white/10 ring-1 ring-white/15 flex items-center justify-center">{icon}</div>}
      </div>
      <div className="mt-4">{children}</div>
    </div>
  );
}

function KeyValue({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <p className="text-sm text-white/60">{k}</p>
      <p className={cn("text-sm text-white/85 truncate max-w-[65%]", mono && "font-mono")}>{v}</p>
    </div>
  );
}

function ChecklistRow({
  item,
}: {
  item: { title: string; status: "pass" | "warn" | "fail"; description?: string; action?: string };
}) {
  const meta =
    item.status === "pass"
      ? { badge: "PASS", cls: "bg-emerald-500/15 ring-emerald-300/20 text-emerald-50/90" }
      : item.status === "fail"
      ? { badge: "FAIL", cls: "bg-blue-500/15 ring-blue-300/20 text-blue-50/90" }
      : { badge: "CHECK", cls: "bg-sky-500/15 ring-sky-300/20 text-sky-50/90" };

  return (
    <div className="rounded-2xl bg-white/5 ring-1 ring-white/10 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-white/90 truncate">{item.title}</p>
          {item.description && <p className="mt-1 text-sm text-white/70">{item.description}</p>}
          {item.action && <p className="mt-1 text-sm text-blue-100/85">{item.action}</p>}
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-1 text-xs font-medium ring-1", meta.cls)}>{meta.badge}</span>
      </div>
    </div>
  );
}

function CoverageCard({ item }: { item: { title: string; tag: string; sev: string } }) {
  const tone = severityTone(item.sev);
  return (
    <div className="rounded-2xl bg-white/5 ring-1 ring-white/10 p-3">
      <div className="flex items-start gap-3">
        <span className={cn("mt-0.5 inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", tone.pill)}>
          {tone.label}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-white/90">{item.title}</p>
          <p className="text-xs text-white/60">{item.tag}</p>
        </div>
      </div>
    </div>
  );
}

function BarRow({ label, pct, tone }: { label: string; pct: number; tone: "critical" | "warn" | "info" }) {
  const bar =
    tone === "critical"
      ? "bg-blue-400/70"
      : tone === "warn"
      ? "bg-sky-400/70"
      : "bg-cyan-400/70";
  return (
    <div>
      <div className="flex items-center justify-between text-xs text-white/60">
        <span>{label}</span>
        <span>{pct}%</span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-white/10 ring-1 ring-white/10 overflow-hidden">
        <div className={cn("h-full rounded-full", bar)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// Icons (inline, no extra libs)
function UploadIcon() {
  return (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-blue-100">
      <path d="M12 16V4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path d="M7 9L12 4L17 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M4 16.5C4 18.9853 5.79086 20 8 20H16C18.2091 20 20 18.9853 20 16.5C20 14.0147 18.2091 13 16 13H15"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M9 13H8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-white/60">
      <path d="M21 21L16.65 16.65" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M11 19C15.4183 19 19 15.4183 19 11C19 6.58172 15.4183 3 11 3C6.58172 3 3 6.58172 3 11C3 15.4183 6.58172 19 11 19Z"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-blue-100">
      <path d="M9 12L11 14L15 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M12 22C17.5228 22 22 17.5228 22 12C22 6.47715 17.5228 2 12 2C6.47715 2 2 6.47715 2 12C2 17.5228 6.47715 22 12 22Z"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-blue-100">
      <path
        d="M12 2L20 6V12C20 17 16.6 20.7 12 22C7.4 20.7 4 17 4 12V6L12 2Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M9 12L11 14L15 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-white/80">
      <path
        d="M3 6C3 4.89543 3.89543 4 5 4H9L11 6H19C20.1046 6 21 6.89543 21 8V18C21 19.1046 20.1046 20 19 20H5C3.89543 20 3 19.1046 3 18V6Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SparkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className="text-white/80">
      <path
        d="M12 2L13.2 7.2L18 8.4L13.2 9.6L12 14.8L10.8 9.6L6 8.4L10.8 7.2L12 2Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M19 12L19.7 15.1L22.8 15.8L19.7 16.5L19 19.6L18.3 16.5L15.2 15.8L18.3 15.1L19 12Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}
