const Employees = (() => {
  const dataUrl = "/api/ohs?action=data&source=employeeRoster";
  const pageSize = 25;
  const initialDepartmentLimit = 8;
  const periodPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
  const unknownRetirement = Date.parse("9999-12-31T00:00:00+08:00");
  const columns = [
    "periode",
    "pers_no",
    "nama",
    "jabatan",
    "departemen",
    "tanggal_pensiun",
  ];
  const order = new Intl.Collator("id-ID", {
    numeric: true,
    sensitivity: "base",
  });
  const number = new Intl.NumberFormat("id-ID");
  const month = new Intl.DateTimeFormat("id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const shortMonth = new Intl.DateTimeFormat("id-ID", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  const date = new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Makassar",
  });

  const byId = (id) => document.getElementById(id);

  function readRoster(csv) {
    const [header = [], ...rows] = DataService.parseCsv(csv);
    const fields = header.map((value) => value.trim().toLowerCase());
    const positions = columns.map((name) => fields.indexOf(name));
    const missing = positions.indexOf(-1);
    if (missing !== -1)
      throw new Error(`Kolom '${columns[missing]}' tidak ditemukan.`);

    const roster = new Map();
    for (const row of rows) {
      const [periodCell, id, name, position, department, retirement] =
        positions.map((index) => row[index]?.trim() ?? "");
      const period = /^\d{4}-\d{2}-01$/.test(periodCell)
        ? periodCell.slice(0, 7)
        : periodCell;
      if (!periodPattern.test(period) || !id) {
        throw new Error(
          "Periode atau nomor personel tidak valid di tab karyawan_detail.",
        );
      }
      if (!roster.has(period)) roster.set(period, []);
      roster.get(period).push({
        id,
        name,
        position,
        department: department || "Departemen belum tercatat",
        retirement,
      });
    }

    for (const people of roster.values()) {
      people.sort(
        (a, b) =>
          order.compare(a.department, b.department) ||
          order.compare(a.name, b.name) ||
          order.compare(a.id, b.id),
      );
    }
    return roster;
  }

  function formatRetirement(value) {
    if (!value) return "Belum tercatat";
    const day = /^(\d{4}-\d{2}-\d{2})(?:T|$)/i.exec(value)?.[1];
    if (!day) return value;

    const calendarDate = new Date(`${day}T00:00:00Z`);
    if (
      !Number.isFinite(calendarDate.getTime()) ||
      calendarDate.toISOString().slice(0, 10) !== day
    ) {
      return "Belum tercatat";
    }
    const localTime =
      value.length > day.length && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
    const time = Date.parse(localTime ? `${value}+08:00` : value);
    return Number.isFinite(time) && time < unknownRetirement
      ? date.format(time)
      : "Belum tercatat";
  }

  function periodDate(period) {
    return new Date(`${period}-01T00:00:00Z`);
  }

  function monthsBetween(first, last) {
    const months = [];
    const end = periodDate(last);
    for (
      const date = periodDate(first);
      date <= end;
      date.setUTCMonth(date.getUTCMonth() + 1)
    ) {
      months.push(date.toISOString().slice(0, 7));
    }
    return months;
  }

  function drawChart(
    canvas,
    type,
    labels,
    values,
    scales,
    style,
    extraOptions = {},
  ) {
    const description = values.flatMap((value, index) =>
      value === null
        ? []
        : [`${labels[index]}, ${number.format(value)} karyawan`],
    );
    canvas.setAttribute("aria-label", description.join(". "));

    const previous = window.Chart.getChart(canvas);
    if (previous) {
      previous.data.labels = labels;
      previous.data.datasets[0].data = values;
      previous.update();
      return;
    }

    new window.Chart(canvas, {
      type,
      data: {
        labels,
        datasets: [{ label: "Karyawan", data: values, ...style }],
      },
      options: {
        locale: "id-ID",
        responsive: true,
        maintainAspectRatio: false,
        scales,
        plugins: { legend: { display: false } },
        ...extraOptions,
      },
    });
  }

  function departmentTick(tick) {
    const name = this.getLabelForValue(tick);
    const limit = this.chart.width < 400 ? 19 : 34;
    return name.length > limit
      ? `${name.slice(0, limit - 1).trimEnd()}…`
      : name;
  }

  function tableRow(person) {
    const row = document.createElement("tr");
    for (const value of [
      person.id,
      person.name,
      person.position,
      person.department,
      formatRetirement(person.retirement),
    ]) {
      row.insertCell().textContent = value || "—";
    }
    return row;
  }

  function start() {
    const period = byId("empPeriod");
    const department = byId("empDepartment");
    const search = byId("empSearch");
    const results = byId("empResults");
    const table = byId("empTableWrap");
    const rows = byId("empRows");
    const pagination = byId("empPagination");
    const prev = byId("empPrev");
    const next = byId("empNext");
    const loading = byId("stateLoading");
    const errorBox = byId("stateError");
    const content = byId("employees");
    const charts = byId("empCharts");
    const barToggle = byId("empBarToggle");
    const blue = getComputedStyle(content).getPropertyValue("--blue").trim();
    let roster = new Map();
    let departmentCounts = [];
    let showAllDepartments = false;
    let page = 0;

    function renderDepartments() {
      if (charts.hidden) return;
      const visible = showAllDepartments
        ? departmentCounts
        : departmentCounts.slice(0, initialDepartmentLimit);
      byId("empDepartmentsPeriod").textContent = month.format(
        periodDate(period.value),
      );
      byId("empBarFrame").style.height =
        `${Math.max(140, visible.length * 30 + 32)}px`;
      barToggle.hidden = departmentCounts.length <= initialDepartmentLimit;
      barToggle.setAttribute("aria-expanded", String(showAllDepartments));
      barToggle.textContent = showAllDepartments
        ? "Tampilkan lebih sedikit"
        : `Tampilkan semua departemen (${number.format(departmentCounts.length)})`;

      drawChart(
        byId("empBarChart"),
        "bar",
        visible.map(([name]) => name),
        visible.map(([, count]) => count),
        {
          x: { beginAtZero: true, ticks: { precision: 0 } },
          y: {
            grid: { display: false },
            ticks: { autoSkip: false, callback: departmentTick },
          },
        },
        { backgroundColor: blue, borderRadius: 4, maxBarThickness: 20 },
        { indexAxis: "y" },
      );
    }

    function renderTrend(periods) {
      if (charts.hidden) return;
      const months = monthsBetween(periods[0], periods.at(-1));
      byId("empTrendNote").hidden = periods.length !== 1;
      drawChart(
        byId("empTrendChart"),
        "line",
        months.map((value) => shortMonth.format(periodDate(value))),
        months.map((value) => roster.get(value)?.length ?? null),
        { y: { ticks: { precision: 0, maxTicksLimit: 6 } } },
        {
          borderColor: blue,
          backgroundColor: blue,
          pointRadius: 4,
          spanGaps: false,
        },
      );
    }

    function render() {
      const people = roster.get(period.value) ?? [];
      const query = search.value.trim().toLocaleLowerCase("id-ID");
      const matches = people.filter(
        (person) =>
          (!department.value || department.value === person.department) &&
          [person.id, person.name, person.position].some((value) =>
            value.toLocaleLowerCase("id-ID").includes(query),
          ),
      );
      const start = page * pageSize;
      const end = Math.min(start + pageSize, matches.length);

      rows.replaceChildren(...matches.slice(start, end).map(tableRow));
      table.hidden = matches.length === 0;
      pagination.hidden = matches.length <= pageSize;
      prev.disabled = page === 0;
      next.disabled = end >= matches.length;
      if (matches.length) {
        results.textContent = `Menampilkan ${number.format(start + 1)}–${number.format(end)} dari ${number.format(matches.length)} karyawan`;
      } else {
        results.textContent = people.length
          ? "Tidak ada karyawan yang cocok."
          : "Belum ada data karyawan.";
      }
    }

    function resetPage() {
      page = 0;
      render();
    }

    function changePeriod() {
      const people = roster.get(period.value) ?? [];
      const counts = new Map();
      for (const person of people) {
        counts.set(person.department, (counts.get(person.department) ?? 0) + 1);
      }
      department.replaceChildren(
        new Option("Semua departemen", ""),
        ...Array.from(
          counts,
          ([name, count]) =>
            new Option(`${name} (${number.format(count)})`, name),
        ),
      );
      department.disabled = !people.length;
      search.disabled = !people.length;
      byId("empTotal").textContent = number.format(people.length);
      byId("empDepartments").textContent = number.format(counts.size);
      departmentCounts = [...counts].sort(
        ([a, countA], [b, countB]) => countB - countA || order.compare(a, b),
      );
      showAllDepartments = false;
      renderDepartments();
      resetPage();
    }

    async function load() {
      content.hidden = true;
      errorBox.hidden = true;
      loading.hidden = false;
      try {
        const response = await fetch(dataUrl);
        if (response.status === 401) {
          window.location.replace("/");
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        roster = readRoster(await response.text());
        const periods = [...roster.keys()].sort();
        period.replaceChildren(
          ...periods
            .slice()
            .reverse()
            .map((value) => new Option(month.format(periodDate(value)), value)),
        );
        if (!periods.length) period.add(new Option("Belum ada periode", ""));
        period.disabled = !periods.length;
        charts.hidden = !window.Chart || !periods.length;
        content.hidden = false;
        changePeriod();
        renderTrend(periods);
      } catch (error) {
        console.error("[Data Karyawan]", error.message);
        errorBox.hidden = false;
      } finally {
        loading.hidden = true;
      }
    }

    period.addEventListener("change", changePeriod);
    barToggle.addEventListener("click", () => {
      showAllDepartments = !showAllDepartments;
      renderDepartments();
    });
    department.addEventListener("change", resetPage);
    search.addEventListener("input", resetPage);
    prev.addEventListener("click", () => {
      page--;
      render();
    });
    next.addEventListener("click", () => {
      page++;
      render();
    });
    byId("retryBtn").addEventListener("click", load);
    load();
  }

  return { start };
})();
