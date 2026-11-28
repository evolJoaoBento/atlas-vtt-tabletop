/**
 * The saved rolls beside the board's dice tray: Atlas 0.21's own panel (`DicePresetsPanel`, copied), with its editor
 * (`DicePresetEditor`: a roll's dice dressed as in the Dice Lab, its bonus and its rules), the flask that keeps a Dice Lab
 * set as a saved roll, and the saved rolls' tour, mounted as Atlas's `DiceDropdownMenu` mounts them. They are the
 * collection's (`dicePresets`), so the board and Atlas show and change the same rolls; the tour is Atlas's too (seen in
 * one, seen in both). The board's tray around it is plain DOM: this holds the panel's React root and what the tray asks
 * of it (open or shut, the tray's roll for the form). A roll is thrown with the board's dice (`savedRolls.ts`).
 */
import type { App } from 'obsidian';
import type { ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DicePresetsPanel } from '../atlasPort/app/react/components/dice/DicePresetsPanel';
import { DicePresetEditor } from '../atlasPort/app/react/components/dice/DicePresetEditor';
import { withPresetReplaced, type DiceShelf, type ShelfChange } from '../atlasPort/app/react/components/dice/diceShelf';
import { useDiceSets } from '../atlasPort/app/react/hooks/useDiceSets';
import { Tutorial } from '../atlasPort/app/onboarding/Tutorial';
import { savedRollsSteps } from '../atlasPort/app/onboarding/savedRollsTour';
import { ContextMenuProvider } from '../atlasPort/app/react/root/ContextMenuContext';
import { AtlasUIContext } from '../atlasPort/shims/atlasUI';
import { SettingsService } from '../atlasPort/shims/settingsService';
import { DiceSetFiles } from '../atlasPort/app/services/diceSets/DiceSetFiles';
import { t } from '../atlasPort/shims/i18n';
import { AtlasBridge } from '../atlasBridge';
import { explainFormula } from './rollRules';
import type { SavedRoll } from './savedRolls';
import type { SavedRollsHost, SavedRollsPanelView } from './savedRollsHost';

/** The id of the saved rolls' tour in Atlas's settings. */
const TOUR = 'savedRolls';

/**
 * Atlas's settings for the saved rolls' tour: whether it is still to show and that it was seen, as Atlas's own (the board's
 * stand-in shows no other tour of Atlas's). Without Atlas, no tour.
 */
function tourSettings(app: App): SettingsService | undefined {
  const base = SettingsService.forApp(app);
  if (!base) return undefined;
  const atlas = new AtlasBridge(app).settings() as { shouldShowTutorial?: (id: string) => boolean; completeTutorial?: (id: string) => void } | null;
  return new Proxy(base, {
    get(target, key) {
      if (key === 'shouldShowTutorial') return (id: string) => id === TOUR && atlas?.shouldShowTutorial?.(id) === true;
      if (key === 'completeTutorial') return (id: string) => { if (id === TOUR) atlas?.completeTutorial?.(id); };
      return Reflect.get(target, key);
    },
  });
}

interface ViewProps {
  host: SavedRollsHost;
  shelf: DiceShelf;
  trayFormula: string;
  editingId: string | null;
  setEditing(id: string | null): void;
  write(change: ShelfChange): void;
  tray: HTMLElement;
  tour: SettingsService | undefined;
}

/** Atlas's panel, its editor floating above it, and its tour, as `DiceDropdownMenu` lays them out. */
function SavedRollsView({ host, shelf, trayFormula, editingId, setEditing, write, tray, tour }: ViewProps): ReactElement {
  const { sets } = useDiceSets(host.app);
  const editing = shelf.presets.find((preset) => preset.id === editingId) ?? null;
  const problemOf = (formula: string): string | null => explainFormula(formula, host.rules());
  return (
    <>
      <DicePresetsPanel
        shelf={shelf}
        onChange={write}
        trayFormula={trayFormula}
        problemOf={problemOf}
        onRoll={(preset) => {
          const problem = host.roll(preset as SavedRoll);
          if (problem) host.warn(problem);
        }}
        onEdit={setEditing}
        sets={sets}
        editingId={editing?.id ?? null}
      >
        {editing && (
          <DicePresetEditor key={editing.id} preset={editing} onSave={(preset) => write(withPresetReplaced(shelf, preset))} onClose={() => setEditing(null)} />
        )}
      </DicePresetsPanel>
      <Tutorial id={TOUR} root={tray} label={t('tour.savedRolls.label')} steps={savedRollsSteps()} settings={tour} />
    </>
  );
}

export class SavedRollsPanel implements SavedRollsPanelView {
  /** Holds the panel's React root, laid out as if the panel were the tray's own child. */
  readonly element: HTMLElement;
  private readonly root: Root;
  private readonly stop: () => void;
  private readonly tour: SettingsService | undefined;
  private open: boolean;
  private trayFormula = '';
  private editing: string | null = null;
  private disposed = false;

  constructor(private readonly parent: HTMLElement, private readonly host: SavedRollsHost) {
    const doc = parent.ownerDocument;
    this.element = doc.createElement('div');
    this.element.className = 'atlas-tabletop-saved-rolls';
    this.element.style.display = 'contents';
    parent.prepend(this.element);
    this.root = createRoot(this.element);
    this.open = host.isOpen();
    this.tour = tourSettings(host.app);
    // Atlas's dice sets, which the flask lists: opened once, as Atlas's plugin opens them (the asset manager may have already;
    // Tabletop's unload lets go of them, `releaseAtlasRecords`).
    if (!DiceSetFiles.forApp(host.app)) {
      void DiceSetFiles.open(host.app).load().catch((error: unknown) => console.error('Tabletop: reading the dice sets failed:', error));
    }
    this.stop = host.onChange(() => this.render());
    this.sync();
  }

  /** Whether saved rolls are offered now (they stay out where the shelf is none). */
  get available(): boolean {
    return this.host.shelf() !== null;
  }

  get isOpen(): boolean {
    return this.open && this.available;
  }

  /** Opens or shuts the panel (P in the tray, the bookmark at its foot); remembered. */
  toggle(): void {
    this.open = !this.open;
    this.host.setOpen(this.open);
    this.sync();
  }

  /** The tray's roll as it is now: what a new saved roll starts from, until the formula is typed in. */
  setTrayFormula(text: string): void {
    if (text === this.trayFormula) return;
    this.trayFormula = text;
    this.render();
  }

  /** The panel as the shelf and its own state say. */
  sync(): void {
    this.render();
  }

  /** Draws the panel again (the shelf changed here or in Atlas). */
  refresh(): void {
    this.render();
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.root.unmount();
    this.element.remove();
  }

  /** Writes a change; a refusal is told, in Atlas's words, and the panel shows what Atlas holds. */
  private write(change: ShelfChange): void {
    this.host.write(change).catch(() => {
      this.host.warn(t('diceRoll.presetsSaveFailed'));
      this.render();
    });
  }

  private render(): void {
    if (this.disposed) return;
    const shelf = this.host.shelf();
    if (!shelf || !this.isOpen) {
      this.editing = null;
      this.root.render(null);
      return;
    }
    if (this.editing && !shelf.presets.some((preset) => preset.id === this.editing)) this.editing = null;
    this.root.render(
      <AtlasUIContext.Provider value={{ app: this.host.app, view: null, pixiApp: null, renderer: null }}>
        <ContextMenuProvider>
          <SavedRollsView
            host={this.host}
            shelf={shelf}
            trayFormula={this.trayFormula}
            editingId={this.editing}
            setEditing={(id) => { this.editing = id; this.render(); }}
            write={(change) => this.write(change)}
            tray={this.parent}
            tour={this.tour}
          />
        </ContextMenuProvider>
      </AtlasUIContext.Provider>,
    );
  }
}
