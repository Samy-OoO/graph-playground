import { AdjacencyPanel } from './components/AdjacencyPanel';
import { AlgorithmPicker } from './components/AlgorithmPicker';
import { AppHeader } from './components/AppHeader';
import { CanvasPanel } from './components/CanvasPanel';
import { Sidebar } from './components/sidebar/Sidebar';
import { WeightDialog } from './components/WeightDialog';
import { useAlgorithm } from './hooks/useAlgorithm';
import { useGraph } from './hooks/useGraph';
import { useGraphEditor } from './hooks/useGraphEditor';
import styles from './App.module.css';
import { SessionNotices } from './components/SessionNotices';
import { useDocumentSession } from './hooks/useDocumentSession';
import { useUnsavedGuard } from './hooks/useUnsavedGuard';
import { ConfirmDialog } from './components/ConfirmDialog';
import { LimitNotice } from './components/LimitNotice';
import { ConflictDialog } from './components/ConflictDialog';
import { SharedGraphBanner } from './components/SharedGraphBanner';

/**
 * App only wires things together:
 *   useGraph        – the graph's data and how it can change
 *   useGraphEditor  – tools, selection, dragging
 *   useAlgorithm    – which algorithm runs, and playback of its steps
 */
export default function App({ sharedSlug = null }: { sharedSlug?: string | null } = {}) {
  const graph = useGraph();
  const editor = useGraphEditor(graph);
  const algorithm = useAlgorithm(graph);
  const session = useDocumentSession(graph);
  const guard = useUnsavedGuard(session);

  return (
    <>
      <AppHeader session={session} guard={guard} />
    
      <main className={styles.app}>
        {sharedSlug && (
          <SharedGraphBanner
            slug={sharedSlug}
            session={session}
            working={{ name: session.name, graph: graph.data }}
            guard={guard}
          />
        )}
        
        <SessionNotices session={session} guard={guard} />
        <LimitNotice nodeCount={graph.nodes.length} edgeCount={graph.edges.length} />

        <div className={styles.workspace}>
          <AdjacencyPanel graph={graph.data} />
          <CanvasPanel graph={graph} editor={editor} algorithm={algorithm} />
          <Sidebar graph={graph} editor={editor} algorithm={algorithm} />
        </div>

        <AlgorithmPicker selected={algorithm.definition} onSelect={algorithm.select} />

        <WeightDialog
          open={editor.pendingEdge !== null}
          onSubmit={editor.confirmEdgeWeight}
          onCancel={editor.cancelEdge}
        />

        <ConflictDialog
          theirs={session.conflict}
          mine={{ name: session.name, nodeCount: graph.nodes.length, edgeCount: graph.edges.length }}
          busy={session.status === 'saving'}
          onLoadTheirs={() => void session.loadTheirs()}
          onKeepMine={() => void session.keepMine()}
          onKeepBoth={() => void session.keepBoth()}
          onClose={session.dismissConflict}
        />

        <ConfirmDialog
          open={guard.asking}
          title="Unsaved changes"
          onCancel={guard.cancel}
          actions={[
            { label: 'Save and continue', variant: 'primary', onClick: () => void guard.saveAndContinue() },
            { label: 'Discard changes', variant: 'danger', onClick: () => void guard.discardAndContinue() },
          ]}
        >
          "${session.name}" has changes that are not saved yet.
        </ConfirmDialog>
      </main>
    </>
  );
}