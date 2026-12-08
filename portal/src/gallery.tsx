import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, ImagePlus, Shirt, X } from 'lucide-react'
import { endpoint, photoSlots, productDate, productPhotos, type Photos, type PhotoSlot, type Product } from './api'
import { Modal } from './modal'

function imageUrl(id: string, thumbnail = false) {
  return endpoint(`/images/${id}${thumbnail ? "?size=thumbnail" : ""}`)
}

export function PhotoThumbnails({ photos }: { photos: Photos }) {
  const visible = photoSlots.filter(slot => photos[slot.key])
  return visible.length ? <div className="photo-thumbnails">{visible.map(slot =>
    <img className="thumb" src={imageUrl(photos[slot.key]!, true)} alt={slot.label} key={slot.key} />)}</div> : '—'
}

function PhotoInput({ id, file, label, disabled, onSelect, onRemove }: {
  id?: string
  file?: File
  label: string
  disabled: boolean
  onSelect: (file: File) => void
  onRemove: () => void
}) {
  const [preview, setPreview] = useState('')
  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <div className="photo-slot">
    <label>
      <span className="photo-slot-cover">{file && preview ? <img src={preview} alt="" />
        : id ? <img src={imageUrl(id, true)} alt="" /> : <ImagePlus size={22} />}</span>
      <span>{label}</span>
      <input type="file" aria-label={`Upload ${label} photo`} accept="image/png,image/jpeg" disabled={disabled}
        onChange={event => {
          const selected = event.target.files?.[0]
          if (selected) onSelect(selected)
          event.target.value = ''
        }} />
    </label>
    {(id || file) && <button className="icon photo-remove" type="button" disabled={disabled} onClick={onRemove}
      aria-label={`Remove ${label} photo`}><X size={15} /></button>}
  </div>
}

export function PhotoInputs({ photos, files, disabled, onSelect, onRemove }: {
  photos: Photos
  files: Partial<Record<PhotoSlot, File>>
  disabled: boolean
  onSelect: (slot: PhotoSlot, file: File) => void
  onRemove: (slot: PhotoSlot) => void
}) {
  return <fieldset className="photo-inputs"><legend>Product photos</legend>
    <div>{photoSlots.map(slot => <PhotoInput key={slot.key} id={photos[slot.key]} file={files[slot.key]} label={slot.label}
      disabled={disabled} onSelect={file => onSelect(slot.key, file)} onRemove={() => onRemove(slot.key)} />)}</div>
  </fieldset>
}

export function ProductCover({ product, onOpen }: { product: Product; onOpen: () => void }) {
  const photos = productPhotos(product)
  const id = photoSlots.map(slot => photos[slot.key]).find(Boolean)
  const count = Object.keys(photos).length
  return id ? <button type="button" className="product-cover" onClick={onOpen} aria-label={`View photos of ${product.name}`}>
    <img src={imageUrl(id, true)} alt="" loading="lazy" />
    <span>{count} {count === 1 ? 'photo' : 'photos'}</span>
  </button> : <span className="product-cover placeholder"><Shirt size={20} /></span>
}

export function Gallery({ product, onClose }: { product: Product; onClose: () => void }) {
  const photos = productPhotos(product)
  const visible = photoSlots.filter(slot => photos[slot.key])
  const track = useRef<HTMLDivElement>(null)
  const [current, setCurrent] = useState(0)
  const go = (index: number) => {
    const element = track.current
    if (!element || index < 0 || index >= visible.length) return
    element.scrollTo({
      left: index * element.clientWidth,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    })
  }
  return <Modal title={product.name} onClose={onClose} className="gallery-dialog">
    <div className="gallery-track" ref={track} tabIndex={0} aria-label="Product photos"
      onScroll={event => {
        const { scrollLeft, clientWidth } = event.currentTarget
        if (clientWidth) setCurrent(Math.min(visible.length - 1, Math.max(0, Math.round(scrollLeft / clientWidth))))
      }}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault()
        go(current + (event.key === 'ArrowLeft' ? -1 : 1))
      }}>
      {visible.map(slot => <img key={slot.key} src={imageUrl(photos[slot.key]!)} alt={`${product.name}, ${slot.label.toLowerCase()} view`} />)}
    </div>
    <div className="gallery-controls">
      <button type="button" className="icon" disabled={current === 0} aria-label="Previous photo" onClick={() => go(current - 1)}><ChevronLeft size={20} /></button>
      <div className="gallery-dots" aria-label="Choose a photo">{visible.map((slot, index) =>
        <button key={slot.key} type="button" aria-label={`${slot.label} view`} aria-current={index === current ? 'true' : undefined}
          onClick={() => go(index)}><span /></button>)}</div>
      <button type="button" className="icon" disabled={current === visible.length - 1} aria-label="Next photo" onClick={() => go(current + 1)}><ChevronRight size={20} /></button>
    </div>
    <p className="gallery-caption" aria-live="polite">{visible[current]?.label} · {current + 1} of {visible.length}</p>
    <div className="gallery-details">
      <p>Size {product.size} · {product.color} · {product.stock} in stock</p>
      <time dateTime={product.created}>{productDate(product.created)} · UTC−5</time>
      {product.observations && <p>{product.observations}</p>}
    </div>
  </Modal>
}
