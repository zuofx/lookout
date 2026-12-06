import { useMemo, useRef, type DragEvent, type ReactElement, type ReactNode } from 'react'

interface Props {
  id: string
  disabled?: boolean
  draggingId: string | null
  overId: string | null
  onDragStart: (id: string) => void
  onDragOver: (id: string) => void
  onDrop: (id: string) => void
  onDragEnd: () => void
  children: (handle: ReactNode) => ReactElement
}

export function SortableTile({
  id,
  disabled = false,
  draggingId,
  overId,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  children,
}: Props) {
  const canDragRef = useRef(false)
  const isDragging = draggingId === id
  const isOver = overId === id && draggingId !== null && draggingId !== id

  const handleDragStart = (e: DragEvent) => {
    if (disabled || !canDragRef.current) {
      e.preventDefault()
      return
    }
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
    onDragStart(id)
  }

  // Same element across renders so memoized tiles receiving it can skip re-rendering.
  const handle = useMemo(
    () => (
      <button
        type="button"
        className="tile-drag-handle"
        aria-label="Drag to reorder"
        title="Drag to reorder"
        disabled={disabled}
        onMouseDown={() => {
          canDragRef.current = !disabled
        }}
        onMouseUp={() => {
          canDragRef.current = false
        }}
        onMouseLeave={() => {
          if (!isDragging) canDragRef.current = false
        }}
        onClick={(e) => e.preventDefault()}
      >
        <span aria-hidden="true">⋮⋮</span>
      </button>
    ),
    [disabled, isDragging],
  )

  return (
    <div
      className={`sortable-tile${isDragging ? ' is-dragging' : ''}${isOver ? ' drag-over' : ''}`}
      draggable={!disabled}
      onDragStart={handleDragStart}
      onDragOver={(e) => {
        if (disabled || !draggingId || draggingId === id) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        onDragOver(id)
      }}
      onDrop={(e) => {
        e.preventDefault()
        if (disabled) return
        onDrop(id)
      }}
      onDragEnd={() => {
        canDragRef.current = false
        onDragEnd()
      }}
    >
      {children(handle)}
    </div>
  )
}
