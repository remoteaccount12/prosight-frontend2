import {
  ComposedChart, Line, Area, Bar, BarChart, XAxis, YAxis,
  ResponsiveContainer, ReferenceLine, Scatter, Tooltip,
  CartesianGrid,
} from 'recharts'

function Tooltip2({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const d = payload[0]?.payload
  if (!d) return null
  return (
    <div className="bg-white border border-ink-200 rounded shadow-sm p-2 text-[11px]">
      <div className="font-medium">{label}</div>
      <div>actual: <span className="font-medium">{Math.round(d.actual).toLocaleString()}</span></div>
      <div>predicted: <span className="font-medium">{Math.round(d.predicted).toLocaleString()}</span></div>
      <div>band: {Math.round(d.lower).toLocaleString()} – {Math.round(d.upper).toLocaleString()}</div>
      <div>deviation: {d.deviation?.toFixed(2)}σ</div>
      {d.is_anomaly && <div className="text-red-600 font-medium">flagged</div>}
    </div>
  )
}

export default function AnomalyChart({ history }) {
  if (!history?.length) return null
  // Add an "anomalyDot" series so anomalies render as red dots on top of the line
  const data = history.map(h => ({
    ...h,
    anomalyDot: h.is_anomaly ? h.actual : null,
  }))

  return (
    <div className="space-y-2">
      <div className="text-[10px] text-ink-500 flex justify-between">
        <span>Actual vs predicted ({history.length}-day window)</span>
        <span className="flex gap-3">
          <span className="flex items-center gap-1"><span className="inline-block w-3 h-[2px] bg-blue-600"/>actual</span>
          <span className="flex items-center gap-1"><span className="inline-block w-3 h-[2px] border-t border-dashed border-amber-600"/>predicted</span>
          <span className="flex items-center gap-1"><span className="inline-block w-3 h-[6px] bg-amber-50 border border-amber-600/40"/>± RMSE band</span>
          <span className="flex items-center gap-1"><span className="inline-block w-2 h-2 rounded-full bg-red-600"/>anomaly</span>
        </span>
      </div>
      <div style={{ width: '100%', height: 160 }}>
        <ResponsiveContainer>
          <ComposedChart data={data} margin={{ top: 6, right: 8, bottom: 4, left: 0 }}>
            <CartesianGrid stroke="#eee" vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 9, fill: '#888' }} interval="preserveStartEnd" tickFormatter={(d) => d.slice(5)} />
            <YAxis tick={{ fontSize: 9, fill: '#888' }} domain={['auto','auto']} tickFormatter={(v) => v >= 1000 ? (v/1000).toFixed(0)+'K' : v} width={42}/>
            <Tooltip content={<Tooltip2/>} />
            <Area type="monotone" dataKey="upper" stroke="none" fill="#FAEEDA" fillOpacity={0.6}/>
            <Area type="monotone" dataKey="lower" stroke="none" fill="#fff" fillOpacity={1}/>
            <Line type="monotone" dataKey="predicted" stroke="#854F0B" strokeWidth={1.4} strokeDasharray="3 2" dot={false}/>
            <Line type="monotone" dataKey="actual" stroke="#185FA5" strokeWidth={1.6} dot={false}/>
            <Scatter dataKey="anomalyDot" fill="#A32D2D" shape="circle" />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="text-[10px] text-ink-500">Daily deviation (× RMSE)</div>
      <div style={{ width: '100%', height: 60 }}>
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 4, left: 0 }}>
            <CartesianGrid stroke="#eee" vertical={false} />
            <XAxis dataKey="date" tick={{ fontSize: 9, fill: '#888' }} interval="preserveStartEnd" tickFormatter={(d) => d.slice(5)}/>
            <YAxis tick={{ fontSize: 9, fill: '#888' }} width={28}/>
            <ReferenceLine y={0} stroke="#888" strokeWidth={0.5}/>
            <ReferenceLine y={1.5} stroke="#854F0B" strokeWidth={0.5} strokeDasharray="2 2"/>
            <ReferenceLine y={-1.5} stroke="#854F0B" strokeWidth={0.5} strokeDasharray="2 2"/>
            <Bar dataKey="deviation" fill="#bbb">
              {data.map((d, i) => (
                <rect key={i} fill={d.is_anomaly ? '#A32D2D' : '#bbb'}/>
              ))}
            </Bar>
            <Tooltip content={<Tooltip2/>} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}
