import { AcervoPanel } from './acervo';

export default function DocumentsPage() {
  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col overflow-y-auto overflow-anchor-none p-4 md:p-6">
      <AcervoPanel />
    </div>
  );
}
