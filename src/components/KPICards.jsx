function Card({ label, value, sub, trend, valueColor = '' }) {
  return (
    <div className="bg-ink-100 rounded-md p-2.5 cursor-default">
      <div className="text-[10px] text-ink-500 mb-0.5">{label}</div>
      <div className={`text-lg font-medium ${valueColor}`}>{value}</div>
      {sub && <div className="text-[10px] text-ink-500 mt-0.5">{sub}</div>}
      {trend && <div className={`text-[10px] mt-0.5 ${trend.startsWith('+') ? 'text-red-600' : 'text-green-600'}`}>{trend}</div>}
    </div>
  )
}

export default function KPICards({ summary }) {
  const reviewedFmt = `${summary.reviewed} / ${summary.qualified_flagged}`
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 mb-3">
      <Card
        label="Qualified alerts"
        value={summary.qualified_flagged}
        sub={`${summary.drops} drops · ${summary.spikes} spikes`}
        valueColor="text-red-600"
      />
      <Card label="Streak 3+" value={summary.sustained_3plus} sub="need action" valueColor="text-amber-600"/>
      <Card label="New today" value={summary.new_today} sub="vs yesterday's run"/>
      <Card label="Resolved" value={summary.resolved_today} sub="cleared overnight" valueColor="text-green-600"/>
      <Card label="Reviewed" value={reviewedFmt} sub={`${summary.qualified_flagged - summary.reviewed} pending`}/>
    </div>
  )
}
