import { useEffect, useState } from 'react'
import { stickersApi } from '../api'
import { errorMessage } from '../api/client'
import { useStickersStore } from '../store/stickers'
import type { StickerSet } from '../types'
import Modal from './Modal'
import Spinner from './Spinner'
import { tr } from '../i18n'

/** Shown when tapping a sticker in a chat: preview its set and add/remove it. */
export default function StickerSetModal({ stickerId, onClose }: { stickerId: number; onClose: () => void }) {
  const [set, setSet] = useState<StickerSet | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const upsertSet = useStickersStore((s) => s.upsertSet)
  const removeSet = useStickersStore((s) => s.removeSet)

  useEffect(() => {
    stickersApi.setOfSticker(stickerId).then(setSet).catch((e) => setError(errorMessage(e, 'Sticker set not found')))
  }, [stickerId])

  const toggle = async () => {
    if (!set) return
    setBusy(true)
    try {
      if (set.installed) {
        await stickersApi.remove(set.id)
        removeSet(set.id)
        setSet({ ...set, installed: false })
      } else {
        const s = await stickersApi.install(set.id)
        upsertSet(s)
        setSet(s)
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      title={set?.title ?? tr("Stickers")}
      onClose={onClose}
      footer={
        set && !set.is_default && !set.is_mine ? (
          <button className={`w-full ${set.installed ? 'btn-ghost text-red-500' : 'btn-primary'}`} onClick={toggle} disabled={busy}>
            {busy ? <Spinner className="h-4 w-4" /> : set.installed ? tr("Remove stickers") : `Add ${set.stickers.length} stickers`}
          </button>
        ) : undefined
      }
    >
      {!set ? (
        <div className="flex justify-center py-10">{error ? <p className="text-red-500">{error}</p> : <Spinner className="h-6 w-6 text-brand-500" />}</div>
      ) : (
        <div className="grid grid-cols-4 gap-2 p-4">
          {set.stickers.map((s) => (
            <img key={s.id} src={s.url} alt={s.emoji} title={s.emoji} className="aspect-square w-full object-contain" />
          ))}
          {set.stickers.length === 0 && <p className="col-span-4 py-6 text-center text-sm text-slate-500">{tr("This set is empty.")}</p>}
        </div>
      )}
    </Modal>
  )
}
