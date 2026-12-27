import { createElement, type DragEvent, type ReactNode } from 'react';
import { Platform } from 'react-native';

/** Web drop zone for files from the computer; elsewhere just the child. A real div: a View passes no drag events on. */
export function DropZone({ onDrop, setDragging, children }: {
  onDrop: (files: File[]) => void; setDragging: (on: boolean) => void; children: ReactNode;
}) {
  if (Platform.OS !== 'web') return children;
  return createElement('div', {
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) return;
      setDragging(false);
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragging(false);
      onDrop(Array.from(e.dataTransfer.files));
    },
  }, children);
}
