import { useEffect, useRef, type ReactNode } from 'react';

interface Props { label: string; close: () => void; children: ReactNode; id?: string }

const Dialog = ({ label, close, children, id }: Props) => {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector<HTMLElement>('[data-focus]')?.focus();
    return () => d.close();
  }, []);
  return <dialog ref={ref} id={id} aria-label={label} onCancel={e => { e.preventDefault(); close(); }}>{children}</dialog>;
};

export default Dialog;
