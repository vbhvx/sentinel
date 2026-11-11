'use client'
import { useActionState, useEffect } from 'react'
import { switchWorkspaceAction } from '@/app/shared-actions'

export function WorkspaceSwitcher({ workspaces, current }: { workspaces: { id: string; name: string }[]; current: string }) {
  const [state, run] = useActionState(switchWorkspaceAction, {})
  useEffect(() => { if (state.redirect) window.location.assign(state.redirect) }, [state.redirect])
  return (
    <form action={run}>
      <label className="sr-only" htmlFor="ws-switch">Workspace</label>
      <select id="ws-switch" name="workspace" defaultValue={current} onChange={(e) => e.currentTarget.form?.requestSubmit()} className="h-9 max-w-44 rounded-md border border-line-strong bg-surface px-2 text-sm">
        {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </form>
  )
}
