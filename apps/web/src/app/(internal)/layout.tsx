import { OsShell } from '@/components/os/os-shell';

export default function InternalLayout({ children }: { children: React.ReactNode }) {
  return <OsShell>{children}</OsShell>;
}
