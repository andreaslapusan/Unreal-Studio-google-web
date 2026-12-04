/**
 * PhotoManager — gestor de fotos UNIFICADO para los dos editores (propiedad en
 * AdminDashboard y formulario de listing en /listing). Pedido por Andreas
 * (2026-10-05):
 *  - Miniaturas a COLOR REAL (sin filtro oscuro cubriendo la foto; las acciones
 *    van en una esquina con un degradado mínimo).
 *  - Click en la foto → se AMPLÍA en un lightbox (color/tamaño real).
 *  - ARRASTRAR para reordenar (la 1ª foto es la principal).
 *  - Botón para marcar una foto como PRINCIPAL (en vez de un campo aparte).
 *  - Botón de eliminar.
 *
 * Trabaja sobre un array de URLs/paths (getImageUrl resuelve a URL pública).
 */
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext, DragOverlay, closestCenter, PointerSensor, KeyboardSensor, useSensor, useSensors,
  type DragStartEvent, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, useSortable, rectSortingStrategy, arrayMove, sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { getImageUrl } from '../lib/supabase';
import { thumbSrc, imgFallback } from '../lib/imageOptimize';

interface PhotoManagerProps {
  photos: string[];
  onReorder: (next: string[]) => void;
  onRemove: (url: string, index: number) => void;
  /** Foto marcada como principal (si no se pasa, se asume la 1ª del array). */
  mainImage?: string;
  /** Marcar una foto como principal. Si no se pasa, el botón de estrella no se muestra. */
  onSetMain?: (url: string) => void;
  /** Borrar TODAS las fotos de golpe. Si no se pasa, el botón no se muestra. */
  onRemoveAll?: () => void;
  /** Columnas del grid (desktop). Por defecto 6. */
  cols?: number;
}

/** Miniatura LIGERA (~400px servida por Supabase) con caja fija: nunca decodifica la original de 2400px. */
const Thumb: React.FC<{ img: string; alt: string; onClick?: () => void }> = ({ img, alt, onClick }) => (
  <img
    src={thumbSrc(getImageUrl(img), 400)}
    onError={imgFallback(getImageUrl(img))}
    loading="lazy"
    decoding="async"
    width={400}
    height={400}
    draggable={false}
    onClick={onClick}
    className="w-full h-full object-cover cursor-zoom-in select-none"
    alt={alt}
  />
);

interface ItemProps {
  id: string; img: string; idx: number; main: boolean;
  onOpen: (i: number) => void; onSetMain?: (url: string) => void; onRemove: (url: string, i: number) => void;
}

// Patrón estándar de @dnd-kit (rectSortingStrategy + DragOverlay): solo los items que se
// desplazan durante el arrastre llevan transform; en reposo NO hay transform/will-change/capas
// GPU por miniatura (el drag nativo HTML5 anterior repintaba todo el grid).
const SortablePhoto: React.FC<ItemProps> = ({ id, img, idx, main, onOpen, onSetMain, onRemove }) => {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      data-photo-item
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      className={`relative aspect-square rounded-xl overflow-hidden group/photo border bg-gray-100 cursor-grab active:cursor-grabbing touch-none
        ${main ? 'border-primary ring-2 ring-primary/40' : 'border-gray-200'}
        ${isDragging ? 'opacity-30' : ''}`}
    >
      <Thumb img={img} alt={main ? t('photoManager.main') : ''} onClick={() => onOpen(idx)} />

      {main && (
        <span className="absolute top-1.5 left-1.5 text-[8px] font-black uppercase tracking-wider bg-primary text-white px-1.5 py-0.5 rounded-md shadow-sm pointer-events-none">
          {t('photoManager.main')}
        </span>
      )}

      {/* Acciones: esquina superior derecha, NO cubren la foto. onPointerDown parado → no inicia arrastre. */}
      <div className="absolute top-1 right-1 flex gap-1 opacity-0 group-hover/photo:opacity-100 focus-within:opacity-100" onPointerDown={(e) => e.stopPropagation()}>
        {onSetMain && !main && (
          <button type="button" title={t('photoManager.setMain')} aria-label={t('photoManager.setMain')}
            onClick={(e) => { e.stopPropagation(); onSetMain(img); }}
            className="w-7 h-7 rounded-lg bg-white text-primary/70 hover:text-primary hover:bg-white shadow flex items-center justify-center">
            <span translate="no" className="material-symbols-outlined text-[16px]">star</span>
          </button>
        )}
        <button type="button" title={t('photoManager.enlarge')} aria-label={t('photoManager.enlarge')}
          onClick={(e) => { e.stopPropagation(); onOpen(idx); }}
          className="w-7 h-7 rounded-lg bg-white text-primary/70 hover:text-primary hover:bg-white shadow flex items-center justify-center">
          <span translate="no" className="material-symbols-outlined text-[16px]">zoom_in</span>
        </button>
        <button type="button" title={t('photoManager.remove')} aria-label={t('photoManager.remove')}
          onClick={(e) => { e.stopPropagation(); onRemove(img, idx); }}
          className="w-7 h-7 rounded-lg bg-white text-red-500/80 hover:text-white hover:bg-red-500 shadow flex items-center justify-center">
          <span translate="no" className="material-symbols-outlined text-[16px]">delete</span>
        </button>
      </div>
    </div>
  );
};

const PhotoManager: React.FC<PhotoManagerProps> = ({ photos, onReorder, onRemove, mainImage, onSetMain, onRemoveAll, cols = 6 }) => {
  const { t } = useTranslation();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<number | null>(null);
  // El click que el navegador dispara al soltar un arrastre NO debe abrir el lightbox.
  const justDragged = useRef(false);
  const openLightbox = (i: number) => { if (!justDragged.current) setLightbox(i); };
  // distance 6px: un click (abrir lightbox / botones) no se confunde con un arrastre.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  if (!photos || photos.length === 0) return null;

  // id estable por URL (+contador si hay duplicadas) → React/dnd-kit mueven nodos, no recrean <img>.
  const ids = photos.map((img, idx) => {
    const dup = photos.slice(0, idx).filter((p) => p === img).length;
    return dup ? `${img}#${dup}` : img;
  });

  const isMain = (url: string, idx: number) =>
    mainImage ? getImageUrl(url) === getImageUrl(mainImage) : idx === 0;

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id));
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    justDragged.current = true;
    setTimeout(() => { justDragged.current = false; }, 0);
    if (!e.over || e.active.id === e.over.id) return;
    const from = ids.indexOf(String(e.active.id));
    const to = ids.indexOf(String(e.over.id));
    if (from >= 0 && to >= 0) onReorder(arrayMove(photos, from, to));
  };
  const activeIdx = activeId ? ids.indexOf(activeId) : -1;

  const gridCls = cols === 4
    ? 'grid grid-cols-3 sm:grid-cols-4 gap-3'
    : 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3';

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-2">
        <p className="text-[11px] text-primary/45 font-semibold flex items-center gap-1.5">
          <span translate="no" className="material-symbols-outlined text-sm text-primary/35">drag_indicator</span>
          {t('photoManager.dragHint')}
        </p>
        {onRemoveAll && (
          <button
            type="button"
            onClick={() => { if (window.confirm(t('photoManager.removeAllConfirm', { count: photos.length, defaultValue: `¿Borrar las ${photos.length} fotos de la galería? No se puede deshacer.` }))) onRemoveAll(); }}
            className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-red-500/90 hover:text-white hover:bg-red-500 border border-red-200 hover:border-red-500 rounded-lg px-2.5 py-1 transition outline-none focus-visible:ring-2 focus-visible:ring-red-300"
          >
            <span translate="no" className="material-symbols-outlined text-[15px]">delete_sweep</span>
            {t('photoManager.removeAll', { count: photos.length, defaultValue: `Borrar todas (${photos.length})` })}
          </button>
        )}
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
        <SortableContext items={ids} strategy={rectSortingStrategy}>
          <div className={gridCls}>
            {photos.map((img, idx) => (
              <SortablePhoto key={ids[idx]} id={ids[idx]} img={img} idx={idx} main={isMain(img, idx)}
                onOpen={openLightbox} onSetMain={onSetMain} onRemove={onRemove} />
            ))}
          </div>
        </SortableContext>
        <DragOverlay>
          {activeIdx >= 0 ? (
            <div className="aspect-square rounded-xl overflow-hidden border border-primary shadow-2xl cursor-grabbing">
              <Thumb img={photos[activeIdx]} alt="" />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Lightbox: foto a tamaño/color real sobre fondo oscuro. */}
      {lightbox !== null && photos[lightbox] && (
        <div className="fixed inset-0 z-[300] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => setLightbox(null)}>
          <button type="button" aria-label="×" className="absolute top-6 right-6 z-[310] text-white/80 hover:text-white hover:scale-110 transition"
            onClick={(e) => { e.stopPropagation(); setLightbox(null); }}>
            <span translate="no" className="material-symbols-outlined text-4xl">close</span>
          </button>
          {photos.length > 1 && (
            <>
              <button type="button" aria-label="‹" className="absolute left-2 md:left-6 z-[310] p-2 rounded-full bg-black/25 hover:bg-black/45 text-white/80 hover:text-white hover:scale-110 transition"
                onClick={(e) => { e.stopPropagation(); setLightbox((lightbox - 1 + photos.length) % photos.length); }}>
                <span translate="no" className="material-symbols-outlined text-4xl md:text-5xl">chevron_left</span>
              </button>
              <button type="button" aria-label="›" className="absolute right-2 md:right-6 z-[310] p-2 rounded-full bg-black/25 hover:bg-black/45 text-white/80 hover:text-white hover:scale-110 transition"
                onClick={(e) => { e.stopPropagation(); setLightbox((lightbox + 1) % photos.length); }}>
                <span translate="no" className="material-symbols-outlined text-4xl md:text-5xl">chevron_right</span>
              </button>
            </>
          )}
          <img src={thumbSrc(getImageUrl(photos[lightbox]), 1600)} onError={imgFallback(getImageUrl(photos[lightbox]))} alt="" onClick={(e) => e.stopPropagation()}
            decoding="async" className="relative z-0 max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl animate-in zoom-in-95 duration-200" />
          <span className="absolute bottom-6 left-1/2 -translate-x-1/2 text-white/80 text-xs font-bold tracking-widest bg-white/10 px-3 py-1.5 rounded-full">
            {lightbox + 1} / {photos.length}
          </span>
        </div>
      )}
    </div>
  );
};

export default PhotoManager;
