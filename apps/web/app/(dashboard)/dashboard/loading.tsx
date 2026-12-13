export default function DashboardLoading() {
  return (
    <div
      className="finance-stack"
      role="status"
      aria-label="Loading your workspace"
    >
      <span className="sr-only">Loading your workspace</span>
      <div
        className="skeleton-line"
        style={{ width: "9rem" }}
        aria-hidden="true"
      />
      <div className="panel skeleton-block" aria-hidden="true" />
      <div className="stat-grid" aria-hidden="true">
        {[1, 2, 3, 4].map((item) => (
          <div key={item} className="panel stat">
            <div className="skeleton-line" />
          </div>
        ))}
      </div>
    </div>
  );
}
