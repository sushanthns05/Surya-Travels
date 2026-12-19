import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RefreshCw } from "lucide-react";
import { Alert, Button, PageHeader, Spinner } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { adminApi } from "@/services/api";
import { formatINR } from "@shared";
import { AdminSection } from "./adminCommon";

interface Analytics {
  totals: Record<string, number>;
  utilization: { activeBusTrips: number; bookedSeats: number };
  daily: { date: string; train: number; bus: number; revenuePaise: number; demoRevenuePaise: number }[];
  note: string;
}

const NAVY = "#142B4A";
const ROYAL = "#2563EB";
const SUN = "#F59E0B";

export function AdminOverview() {
  const { data, loading, error, reload } = useAsync(() => adminApi<Analytics>("getAdminAnalytics"), []);
  if (loading && !data) return <Spinner label="Loading analytics" />;
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!data) return null;
  const t = data.totals;
  const daily = data.daily.map((d) => ({ ...d, label: d.date.slice(5), total: d.train + d.bus, revenue: d.revenuePaise / 100, demoRevenue: d.demoRevenuePaise / 100 }));
  const kpis: [string, string | number, string?][] = [
    ["Total users", t.users],
    ["Total bookings", t.bookings],
    ["Train bookings", t.trainBookings],
    ["Bus bookings", t.busBookings],
    ["Today's bookings", t.todaysBookings, "IST"],
    ["Upcoming journeys", t.upcomingJourneys, "last 30 days of bookings"],
    ["Completed journeys", t.completedJourneys, "last 30 days of bookings"],
    ["Cancelled bookings", t.cancelled],
    ["Revenue (verified)", formatINR(t.verifiedRevenuePaise), "real payments only"],
    ["Pre-launch test payments", formatINR(t.demoRevenuePaise), "no money involved"],
    ["Pending payments", t.pendingPayments],
    ["Refunds pending", t.refundsPending],
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Overview" subtitle={data.note} actions={<Button variant="outline" size="sm" onClick={() => void reload()} loading={loading} icon={<RefreshCw className="size-4" />}>Refresh</Button>} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        {kpis.map(([label, value, sub]) => (
          <div key={label} className="card p-4">
            <p className="text-xs font-medium text-muted">{label}</p>
            <p className="mt-1 text-xl font-bold tabular-nums">{value}</p>
            {sub && <p className="text-[0.7rem] text-muted">{sub}</p>}
          </div>
        ))}
        <div className="card p-4">
          <p className="text-xs font-medium text-muted">Bus inventory utilisation</p>
          <p className="mt-1 text-xl font-bold tabular-nums">{data.utilization.bookedSeats} seats</p>
          <p className="text-[0.7rem] text-muted">booked across {data.utilization.activeBusTrips} upcoming trips</p>
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <AdminSection title="Booking trends (30 days)">
          <div className="h-72 p-3">
            <ResponsiveContainer>
              <AreaChart data={daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e7ec" />
                <XAxis dataKey="label" fontSize={11} />
                <YAxis allowDecimals={false} fontSize={11} />
                <Tooltip />
                <Legend />
                <Area type="monotone" dataKey="train" name="Train" stackId="1" stroke={NAVY} fill={NAVY} fillOpacity={0.25} />
                <Area type="monotone" dataKey="bus" name="Bus" stackId="1" stroke={SUN} fill={SUN} fillOpacity={0.3} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </AdminSection>
        <AdminSection title="Revenue trends (30 days, ₹)">
          <div className="h-72 p-3">
            <ResponsiveContainer>
              <BarChart data={daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e7ec" />
                <XAxis dataKey="label" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip formatter={(v) => `₹${Number(v).toLocaleString("en-IN")}`} />
                <Legend />
                <Bar dataKey="revenue" name="Verified revenue" fill={ROYAL} />
                <Bar dataKey="demoRevenue" name="Test payments" fill="#cbd5e1" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </AdminSection>
        <AdminSection title="Train vs bus bookings">
          <div className="h-72 p-3">
            <ResponsiveContainer>
              <PieChart>
                <Pie data={[{ name: "Train", value: t.trainBookings }, { name: "Bus", value: t.busBookings }]} dataKey="value" nameKey="name" innerRadius={60} outerRadius={95} label>
                  <Cell fill={NAVY} />
                  <Cell fill={SUN} />
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </AdminSection>
        <AdminSection title="Daily booking activity">
          <div className="h-72 p-3">
            <ResponsiveContainer>
              <BarChart data={daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e7ec" />
                <XAxis dataKey="label" fontSize={11} />
                <YAxis allowDecimals={false} fontSize={11} />
                <Tooltip />
                <Bar dataKey="total" name="Bookings created" fill={NAVY} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </AdminSection>
      </div>
    </div>
  );
}
