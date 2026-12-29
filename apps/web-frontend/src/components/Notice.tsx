import { AlertTriangle, Info, WifiOff } from 'lucide-react';

export default function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warning' | 'offline';
  children: React.ReactNode;
}) {
  const styles = {
    info: 'border-ocean/20 bg-ocean/8 text-ocean-dark',
    warning: 'border-amber-300 bg-amber-50 text-amber-900',
    offline: 'border-slate-300 bg-slate-100 text-slate-700',
  }[tone];
  const Icon = tone === 'warning' ? AlertTriangle : tone === 'offline' ? WifiOff : Info;

  return (
    <div className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm ${styles}`}>
      <Icon size={18} className="mt-0.5 shrink-0" />
      <div className="leading-relaxed">{children}</div>
    </div>
  );
}
