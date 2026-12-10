import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  Select,
  Skeleton,
  Stepper,
  Textarea,
  Toggle,
  useToast,
  VegMark,
} from '../ui';

/** Development-only page that shows every design-system component (route exists only in `npm run dev`). */
export default function UiShowcase() {
  const toast = useToast();
  const [on, setOn] = useState(true);
  const [qty, setQty] = useState(1);
  const [modal, setModal] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [dark, setDark] = useState(false);

  return (
    <div className={dark ? 'dark' : ''}>
      <main className="mx-auto min-h-dvh max-w-3xl bg-bg px-4 py-6 text-ink">
        <PageHeader
          title="Design system"
          subtitle="Every component in one place"
          actions={<Toggle label="Dark mode" checked={dark} onChange={setDark} />}
        />
        <div className="flex flex-col gap-4">
          <Card>
            <h2 className="mb-3 font-bold">Buttons</h2>
            <div className="flex flex-wrap gap-2">
              <Button>Primary</Button>
              <Button variant="secondary">Secondary</Button>
              <Button variant="danger">Danger</Button>
              <Button variant="ghost">Ghost</Button>
              <Button loading>Saving</Button>
              <Button disabled>Disabled</Button>
            </div>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Fields</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Item name" placeholder="Paneer Tikka" help="Shown on the menu" />
              <Input
                label="Price (₹)"
                error="Enter a price between 0 and 1,00,000."
                defaultValue="-5"
              />
              <Select label="Category">
                <option>Starters</option>
                <option>Mains</option>
              </Select>
              <Textarea label="Note" />
            </div>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Controls</h2>
            <Toggle
              label="Available"
              description="Customers can order it"
              checked={on}
              onChange={setOn}
            />
            <div className="mt-3 flex items-center gap-3">
              <Stepper label="Garlic naan" value={qty} onChange={setQty} />
              <VegMark veg />
              <VegMark veg={false} />
            </div>
          </Card>
          <Card>
            <h2 className="mb-3 font-bold">Badges and states</h2>
            <div className="flex flex-wrap gap-2">
              <Badge>Neutral</Badge>
              <Badge tone="success">Accepted</Badge>
              <Badge tone="warning">Pending</Badge>
              <Badge tone="danger">Rejected</Badge>
              <Badge tone="info">Bill requested</Badge>
              <Badge tone="primary">Required</Badge>
            </div>
            <div className="mt-4 flex flex-col gap-2">
              <Skeleton className="h-6 w-1/2" />
              <Skeleton className="h-16 w-full" />
            </div>
          </Card>
          <EmptyState
            title="No items yet"
            body="Add your first item."
            action={<Button>Add item</Button>}
          />
          <ErrorState onRetry={() => toast.show('Retried')} />
          <Card>
            <h2 className="mb-3 font-bold">Overlays</h2>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setModal(true)}>
                Modal
              </Button>
              <Button variant="secondary" onClick={() => setSheet(true)}>
                Bottom sheet
              </Button>
              <Button variant="secondary" onClick={() => setConfirm(true)}>
                Confirm
              </Button>
              <Button variant="secondary" onClick={() => toast.show('Saved')}>
                Toast
              </Button>
              <Button
                variant="secondary"
                onClick={() =>
                  toast.show('Item deleted', 'success', {
                    label: 'Undo',
                    onClick: () => toast.show('Restored'),
                  })
                }
              >
                Toast with undo
              </Button>
              <Button
                variant="secondary"
                onClick={() => toast.show('Something went wrong.', 'error')}
              >
                Error toast
              </Button>
            </div>
          </Card>
        </div>
        <Modal open={modal} onClose={() => setModal(false)} title="Modal title">
          <p>Escape or the × button closes it. Tab stays inside.</p>
        </Modal>
        <Modal open={sheet} onClose={() => setSheet(false)} title="Bottom sheet" sheet>
          <p>On phones this slides up from the bottom.</p>
        </Modal>
        <ConfirmDialog
          open={confirm}
          title="Delete this item?"
          body="You can undo for a few seconds."
          confirmLabel="Delete"
          danger
          onCancel={() => setConfirm(false)}
          onConfirm={() => setConfirm(false)}
        />
      </main>
    </div>
  );
}
