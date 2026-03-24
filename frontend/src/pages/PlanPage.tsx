export default function PlanPage() {
  return (
    <div className="page-shell">
      <section className="detail-card birds-page-card">
        <div className="location-page-head">
          <div>
            <h1>行程规划</h1>
            <p className="muted">P1 开发中：下一步将接入 /api/plan 生成 1-7 天观鸟拍摄行程。</p>
          </div>
        </div>

        <div className="empty" style={{ minHeight: 220 }}>
          当前版本先完成地图与地点详情主链路，行程规划将在下一包落地。
        </div>
      </section>
    </div>
  )
}
