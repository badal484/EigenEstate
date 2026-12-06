/* eslint-disable eigen/no-hardcoded-ui-text */
import { useState } from "react";
import {
  Avatar,
  Badge,
  Banner,
  BarChart,
  Breadcrumbs,
  Button,
  Card,
  ChatBubble,
  ChatThread,
  Checkbox,
  Combobox,
  DataTable,
  DatePicker,
  Dialog,
  DonutChart,
  Drawer,
  DropdownMenu,
  EmptyState,
  FileDropzone,
  FilterBar,
  IconButton,
  Input,
  KanbanBoard,
  LegalNotice,
  LineChart,
  MoneyInput,
  PageHeader,
  Pagination,
  PhoneInput,
  Popover,
  Radio,
  SegmentedControl,
  Select,
  Skeleton,
  StatCard,
  Stepper,
  Switch,
  Tabs,
  Textarea,
  Timeline,
  Tooltip,
  useUiToast,
} from "@eigen/ui";
import { Plus, Settings } from "lucide-react";
import { useTheme } from "../lib/theme.tsx";

export function DevUiPage() {
  const { theme, toggle } = useTheme();
  const toast = useUiToast();
  const [money, setMoney] = useState("8000000");
  const [combo, setCombo] = useState("pune");
  const [sw, setSw] = useState(true);
  const [tab, setTab] = useState("all");
  const [seg, setSeg] = useState("week");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set(["1"]));
  const [page, setPage] = useState(1);

  return (
    <div className="space-y-space-8 max-w-content mx-auto">
      <PageHeader
        title="Eigen Estate Design System (/dev/ui)"
        description="Development-only showcase of every @eigen/ui component in light and dark themes."
        breadcrumbs={<Breadcrumbs items={[{ label: "Dev" }, { label: "UI System" }]} />}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={toggle}>
              Toggle theme ({theme})
            </Button>
            <Button variant="brand" onClick={() => toast.push("Toast from @eigen/ui", "success")}>
              Show toast
            </Button>
          </div>
        }
      />

      <Card density="spacious" className="space-y-space-4">
        <h2 className="heading-2 text-ink">Buttons &amp; Badges</h2>
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="brand">Talk to advisor</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="primary" loading>
            Loading
          </Button>
          <Button variant="secondary" disabled disabledReason="Permission required">
            Disabled
          </Button>
          <IconButton
            label="Add"
            icon={<Plus className="h-4 w-4" strokeWidth={1.5} />}
            variant="secondary"
          />
          <Tooltip content="Settings tooltip">
            <IconButton
              label="Settings"
              icon={<Settings className="h-4 w-4" strokeWidth={1.5} />}
              variant="ghost"
            />
          </Tooltip>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="neutral">Neutral</Badge>
          <Badge tone="brand">AI Advisor</Badge>
          <Badge tone="success">Delivered</Badge>
          <Badge tone="warning">Due soon</Badge>
          <Badge tone="danger">Overdue</Badge>
          <Badge tone="info">Scheduled</Badge>
        </div>
      </Card>

      <div className="grid gap-space-4 sm:grid-cols-3">
        <StatCard
          label="New enquiries"
          value={42}
          changeLabel="+12% this week"
          changeTone="positive"
        />
        <StatCard
          label="Overdue instalments"
          value="₹12,50,000"
          changeLabel="3 buyers"
          changeTone="negative"
        />
        <StatCard label="Active projects" value={6} changeLabel="Pune & Lucknow" />
      </div>

      <div className="space-y-space-3">
        <Banner tone="info" title="Info">
          Scheduled maintenance tonight at 02:30 IST.
        </Banner>
        <Banner tone="warning" title="Attention">
          Support access active until 18:00 IST.
        </Banner>
        <Banner tone="restricted" title="Restricted">
          Account is in grace period; service messages continue.
        </Banner>
        <LegalNotice>This is not legal advice. Draft notice pending lawyer review.</LegalNotice>
      </div>

      <Card density="spacious" className="space-y-space-4">
        <h2 className="heading-2 text-ink">Form Controls</h2>
        <div className="grid gap-space-4 sm:grid-cols-2 lg:grid-cols-3">
          <Input label="Buyer name" placeholder="Priya Sharma" hint="Shown on booking" />
          <Input label="With error" error="Enter a valid 10-digit number" defaultValue="123" />
          <MoneyInput label="Budget (INR)" value={money} onChange={setMoney} />
          <PhoneInput label="Mobile number" />
          <DatePicker label="Due date" />
          <Select
            label="Language"
            options={[
              { value: "en", label: "English" },
              { value: "hi", label: "हिन्दी" },
            ]}
          />
          <Combobox
            label="City"
            value={combo}
            onChange={setCombo}
            searchPlaceholder="Search city"
            options={[
              { value: "pune", label: "Pune" },
              { value: "mumbai", label: "Mumbai" },
              { value: "lucknow", label: "Lucknow" },
            ]}
          />
          <Textarea label="Notes" placeholder="2BHK in Wakad, prefers morning calls" />
          <div className="space-y-2 pt-2">
            <Checkbox label="Consent granted for WhatsApp & calls" defaultChecked />
            <Radio name="demo-radio" label="Self-use" defaultChecked />
            <Switch checked={sw} onChange={setSw} label="AI auto-reply enabled" />
          </div>
        </div>
        <FileDropzone
          label="Drop PDF or image"
          hint="Max 50 MB · Scanned with ClamAV"
          onFiles={() => {}}
        />
      </Card>

      <Card density="spacious" className="space-y-space-4">
        <h2 className="heading-2 text-ink">DataTable &amp; Navigation</h2>
        <FilterBar searchValue="" onSearchChange={() => {}} searchPlaceholder="Search contacts" />
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: "all", label: "All", count: 2 },
            { id: "open", label: "Open", count: 1 },
          ]}
        />
        <SegmentedControl
          activeId={seg}
          onChange={setSeg}
          items={[
            { id: "week", label: "Week" },
            { id: "day", label: "Day" },
          ]}
        />
        <DataTable
          selectable
          selectedKeys={selected}
          onSelectionChange={setSelected}
          bulkActions={
            <Button size="sm" variant="secondary">
              Assign owner
            </Button>
          }
          rowKey={(r) => r.id}
          rows={[
            { id: "1", name: "Priya Sharma", amount: "₹80,00,000", status: "Active" },
            { id: "2", name: "रोहित वर्मा", amount: "₹1,25,00,000", status: "Pending" },
          ]}
          columns={[
            {
              key: "name",
              label: "Name",
              sortable: true,
              sortValue: (r) => r.name,
              render: (r) => r.name,
            },
            { key: "amount", label: "Budget", align: "right", mono: true, render: (r) => r.amount },
            {
              key: "status",
              label: "Status",
              render: (r) => (
                <Badge tone={r.status === "Active" ? "success" : "warning"}>{r.status}</Badge>
              ),
            },
          ]}
        />
        <Pagination page={page} totalPages={3} onPageChange={setPage} />
      </Card>

      <div className="grid gap-space-6 lg:grid-cols-2">
        <Card className="space-y-space-4">
          <h2 className="heading-2 text-ink">Stepper, Timeline &amp; Chat</h2>
          <Stepper
            steps={[
              { id: "1", label: "Details", status: "done" },
              { id: "2", label: "Audience", status: "current" },
              { id: "3", label: "Launch", status: "upcoming" },
            ]}
          />
          <Timeline
            items={[
              {
                id: "1",
                title: "Site visit booked",
                timestamp: "12 Jan 2027",
                badge: <Badge tone="success">Confirmed</Badge>,
              },
              {
                id: "2",
                title: "AI call completed",
                timestamp: "11 Jan 2027",
                description: "Score 88/100",
              },
            ]}
          />
          <ChatThread>
            <ChatBubble sender="customer" author="Priya Sharma" timestamp="10:15">
              Is 2BHK available in Tower A?
            </ChatBubble>
            <ChatBubble sender="advisor" author="Eigen Advisor" timestamp="10:15">
              Yes, 4 units are available starting at ₹78 lakh.
            </ChatBubble>
            <ChatBubble sender="note" author="Internal note" timestamp="10:16">
              Buyer prefers Saturday morning visit.
            </ChatBubble>
          </ChatThread>
        </Card>

        <Card className="space-y-space-4">
          <h2 className="heading-2 text-ink">Charts &amp; Overlays</h2>
          <BarChart
            data={[
              { label: "WhatsApp", value: 120 },
              { label: "Voice", value: 45 },
              { label: "Web", value: 28 },
            ]}
          />
          <LineChart
            data={[
              { label: "Mon", value: 12 },
              { label: "Tue", value: 19 },
              { label: "Wed", value: 15 },
              { label: "Thu", value: 28 },
            ]}
          />
          <DonutChart
            data={[
              { label: "Won", value: 14 },
              { label: "Open", value: 32 },
              { label: "Lost", value: 8 },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Avatar name="Priya Sharma" />
            <Button onClick={() => setDialogOpen(true)}>Open Dialog</Button>
            <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
              Open Drawer
            </Button>
            <Popover trigger={<Button variant="ghost">Popover</Button>}>
              <p className="body text-ink">Popover content</p>
            </Popover>
            <DropdownMenu
              trigger={<Button variant="ghost">Menu</Button>}
              items={[
                { id: "1", label: "Edit", onSelect: () => {} },
                { id: "2", label: "Delete", danger: true, onSelect: () => {} },
              ]}
            />
          </div>
          <Skeleton className="h-8 w-full" />
          <EmptyState message="No items yet" action={<Button size="sm">Create item</Button>} />
        </Card>
      </div>

      <KanbanBoard
        itemKey={(i) => i.id}
        renderCard={(i) => <div className="body-strong text-ink">{i.title}</div>}
        columns={[
          { id: "new", title: "New", items: [{ id: "k1", title: "Aarav Mehta · 2BHK" }] },
          { id: "visit", title: "Site Visit", items: [{ id: "k2", title: "Kavita Rao · 3BHK" }] },
        ]}
      />

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} title="Confirm action">
        <p className="body text-ink-muted">Dialog body styled with tokens.css.</p>
      </Dialog>

      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Details drawer">
        <p className="body text-ink-muted">Side sheet drawer content.</p>
      </Drawer>
    </div>
  );
}
