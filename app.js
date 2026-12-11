// ==========================================================================
// COLLEGE TIMETABLE SYSTEM - CLIENT APPLICATION CODE (MMCTT FRESH VERSION)
// ==========================================================================

// --- MOCK DATABASE FALLBACK (CLEARED FOR DIRECT GOOGLE SHEETS MODE) ---
const MOCK_DATABASE = {
  classes: [],
  faculty: [],
  subjects: [],
  subjectfaculty: [],
  timetable: []
};

// Helper to retrieve values from spreadsheet rows case-insensitively and space-insensitively.
// This is critical since spreadsheet headers can vary (e.g., 'Department' vs 'department' vs 'Dept').
function getVal(obj, ...keys) {
  if (!obj) return "";
  for (let key of keys) {
    const cleanKey = String(key).toLowerCase().replace(/[\s_-]/g, "");
    for (const [k, v] of Object.entries(obj)) {
      const cleanK = String(k).toLowerCase().replace(/[\s_-]/g, "");
      if (cleanK === cleanKey) {
        return String(v).trim();
      }
    }
  }
  return "";
}

// Normalize Subjects rows that were entered with the columns in this order:
// Category | Subject Code | Subject Name | Department | Semester
// The official sheet header order is:
// Subject Code | Subject Name | Category | Department | Semester
// This prevents duplicate dropdown values such as "Major 7" from being used
// as subject codes and selecting a course from another department.
function normalizeSubjectRows(rows) {
  const categoryPattern = /^(major|minor|vac|sec|mdc|aec)(\s*\d+)?$/i;
  const courseCodePattern = /^(ku|u|mscs)[a-z0-9]+$/i;

  return (Array.isArray(rows) ? rows : []).map(row => {
    if (!row || typeof row !== "object") return row;

    const currentCode = getVal(row, "Subject Code", "SubjectCode");
    const currentName = getVal(row, "Subject Name", "SubjectName");
    const currentCategory = getVal(row, "Category", "Course Category");

    // Detect the alternate/malformed column order only when both the category
    // and course-code patterns match. Correctly arranged rows remain unchanged.
    if (categoryPattern.test(currentCode) && courseCodePattern.test(currentName)) {
      return {
        ...row,
        "Subject Code": currentName,
        "Subject Name": currentCategory,
        "Category": currentCode
      };
    }

    return row;
  });
}

// --- GLOBAL APPLICATION STATE ---
let db = { ...MOCK_DATABASE };
let config = {
  // Hardcoded deployment Google Apps Script URL for MMCTT portal
  apiUrl: "https://script.google.com/macros/s/AKfycbzkVPeSdg1jvGG7AK00OrvTBfy3vb9stuz6tHnuaqIVm8Zfy5h30qN6xO7fAUTjcbu0Hw/exec"
};

// Selections
let activeFilters = {
  academicYear: "2026-2027",
  semester: "",
  department: "",
  classId: "",
  mode: "teacher",     // "class" or "teacher"
  teacherId: ""      // Selected Faculty ID in teacher mode
};

// Timetable Grid data state representing current layout:
// Key: "Day_PeriodIndex" (e.g., "Monday_0", "Tuesday_4")
// Value: { subjectCode: "...", faculty: ["F001", "F002"] } OR in teacher mode: { subjectCode: "...", classId: "..." }
let gridState = {};
// Temporary in-memory clipboard for copying individual Teacher Mode timetable cells.
let teacherCellClipboard = null;

// Cell currently being edited
let currentEditingCell = {
  day: "",
  periodIndex: -1
};

// Mapping of column indexes to Period names inside Google Sheet database
const PERIOD_DATABASE_MAP = ["Hour 1", "Hour 2", "Hour 3", "Hour 4", "Hour 5"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

// --- DOM ELEMENTS ---
const elements = {
  // Mode Selection Tabs
  tabClassMode: document.getElementById("tab-class-mode"),
  tabTeacherMode: document.getElementById("tab-teacher-mode"),
  
  // Sidebar Filters
  selectAY: document.getElementById("select-academic-year"),
  selectSem: document.getElementById("select-semester"),
  selectDept: document.getElementById("select-department"),
  
  classFilterGroup: document.getElementById("class-filter-group"),
  selectClass: document.getElementById("select-class"),
  
  teacherFilterGroup: document.getElementById("teacher-filter-group"),
  selectTeacher: document.getElementById("select-teacher"),
  
  btnLoadClass: document.getElementById("btn-load-class"),
  
  // Top Action Bar
  badgeStatus: document.getElementById("badge-status"),
  lblCurrentClass: document.getElementById("lbl-current-class"),
  btnCopyTimetable: document.getElementById("btn-copy-timetable"),
  btnPrint: document.getElementById("btn-print"),
  btnSave: document.getElementById("btn-save"),
  
  // Workspace Views
  welcomeScreen: document.getElementById("welcome-screen"),
  timetableGridWrapper: document.getElementById("timetable-grid-wrapper"),
  timetableTbody: document.getElementById("timetable-tbody"),
  
  // Copy Modal
  modalCopy: document.getElementById("modal-copy"),
  selectCopySource: document.getElementById("copy-source-class"),
  btnConfirmCopy: document.getElementById("btn-confirm-copy"),
  btnCloseCopy: document.getElementById("btn-close-copy"),
  
  // Cell Edit Modal
  modalCellEdit: document.getElementById("modal-cell-edit"),
  cellEditTitle: document.getElementById("cell-edit-title"),
  cellEditSubtitle: document.getElementById("cell-edit-subtitle"),
  
  teacherCellSemester: document.getElementById("teacher-cell-semester"),
  teacherCellProgramme: document.getElementById("teacher-cell-programme"),
  teacherCellSemesterGroup: document.getElementById("teacher-cell-semester-group"),
  teacherCellProgrammeGroup: document.getElementById("teacher-cell-programme-group"),
  
  cellSelectSubject: document.getElementById("cell-select-subject"),
  facultyAssignmentSection: document.getElementById("faculty-assignment-section"),
  cellSelectFaculty1: document.getElementById("cell-select-faculty1"),
  chkTwoFaculty: document.getElementById("chk-two-faculty"),
  faculty2Wrapper: document.getElementById("faculty2-wrapper"),
  cellSelectFaculty2: document.getElementById("cell-select-faculty2"),
  dialogClashWarning: document.getElementById("dialog-clash-warning"),
  dialogClashMsg: document.getElementById("dialog-clash-msg"),
  btnClearCell: document.getElementById("btn-clear-cell"),
  btnApplyCell: document.getElementById("btn-apply-cell"),
  btnCloseCellEdit: document.getElementById("btn-close-cell-edit"),
  
  // Toasts
  toastContainer: document.getElementById("toast-container")
};

// --- INITIALIZATION ---
document.addEventListener("DOMContentLoaded", () => {
  initApp();
});

function initApp() {
  // 1. Initial Icon Load
  lucide.createIcons();
  elements.tabTeacherMode.classList.add("active");
  elements.tabClassMode.classList.remove("active");
  elements.selectSem.value = "ODD";

  elements.classFilterGroup.classList.add("hide");
  elements.teacherFilterGroup.classList.remove("hide");
  // 2. Fetch database from Google Sheets
  fetchDataFromGoogleSheets();
  
  // 3. Set Event Listeners
  setupEventListeners();
}

function setupEventListeners() {
  // Mode Switches
  elements.tabClassMode.addEventListener("click", () => switchMode("class"));
  elements.tabTeacherMode.addEventListener("click", () => switchMode("teacher"));

  // Cascading Filter Listeners
  elements.selectAY.addEventListener("change", handleFilterChange);
  elements.selectSem.addEventListener("change", handleFilterChange);
  elements.selectDept.addEventListener("change", handleFilterChange);
  
  elements.selectClass.addEventListener("change", () => {
    elements.btnLoadClass.disabled = !elements.selectClass.value;
  });
  
  elements.selectTeacher.addEventListener("change", () => {
    elements.btnLoadClass.disabled = !elements.selectTeacher.value;
  });
  
  // Load Buttons
  elements.btnLoadClass.addEventListener("click", loadTimetableForSelectedClass);
  
  // Top Action Bar Buttons
  elements.btnSave.addEventListener("click", saveTimetableToSheets);
  elements.btnPrint.addEventListener("click", () => window.print());
  elements.btnCopyTimetable.addEventListener("click", openCopyModal);
  
  // Copy Modal Handlers
  elements.btnCloseCopy.addEventListener("click", () => closeModal(elements.modalCopy));
  elements.selectCopySource.addEventListener("change", () => {
    elements.btnConfirmCopy.disabled = !elements.selectCopySource.value;
  });
  elements.btnConfirmCopy.addEventListener("click", executeCopyTimetable);
  
  // Cell Edit Modal Handlers
  elements.btnCloseCellEdit.addEventListener("click", () => closeModal(elements.modalCellEdit));
  elements.teacherCellSemester.addEventListener("change", populateTeacherCellSubjects);
  elements.teacherCellProgramme.addEventListener("change", populateTeacherCellSubjects);
  elements.cellSelectSubject.addEventListener("change", handleSubjectSelectionInDialog);
  elements.chkTwoFaculty.addEventListener("change", toggleSecondFacultyField);
  
  elements.cellSelectFaculty1.addEventListener("change", checkForSchedulingClashes);
  elements.cellSelectFaculty2.addEventListener("change", checkForSchedulingClashes);
  
  elements.btnClearCell.addEventListener("click", clearCellInGrid);
  elements.btnApplyCell.addEventListener("click", applyCellEditToGrid);
  
  // Global modal overlay click to close
  window.addEventListener("click", (e) => {
    if (e.target.classList.contains("modal")) {
      closeModal(e.target);
    }
  });
}

// --- MODE SWITCH UTILITY ---
function switchMode(mode) {
  if (activeFilters.mode === mode) return;
  activeFilters.mode = mode;
  
  if (mode === "class") {
    elements.tabClassMode.classList.add("active");
    elements.tabTeacherMode.classList.remove("active");
    elements.classFilterGroup.classList.remove("hide");
    elements.teacherFilterGroup.classList.add("hide");
  } else {
    elements.tabClassMode.classList.remove("active");
    elements.tabTeacherMode.classList.add("active");
    elements.classFilterGroup.classList.add("hide");
    elements.teacherFilterGroup.classList.remove("hide");
  }
  
  // Reset active selections
  elements.selectClass.value = "";
  elements.selectTeacher.value = "";
  elements.btnLoadClass.disabled = true;
  
  // Reset grids
  elements.welcomeScreen.classList.remove("hide");
  elements.timetableGridWrapper.classList.add("hide");
  
  // Disable actions
  elements.btnSave.disabled = true;
  elements.btnPrint.disabled = true;
  elements.btnCopyTimetable.disabled = true;
  
  handleFilterChange();
}

// --- SYSTEM MODE CONTROL ---
function updateSystemMode(isOnline) {
  if (isOnline) {
    elements.badgeStatus.textContent = "MMCTT Connected";
    elements.badgeStatus.className = "badge badge-success";
  } else {
    elements.badgeStatus.textContent = "MMCTT Offline";
    elements.badgeStatus.className = "badge badge-neutral";
  }
}

// --- DATABASE FETCHING (Google Sheets Integration) ---
async function fetchDataFromGoogleSheets() {
  if (!config.apiUrl) return;
  
  showToast("Connecting ...", "warning");
  
  try {
    const response = await fetch(config.apiUrl);
    const json = await response.json();
    
    if (json.status === "success") {
      db.classes = json.data.classes || [];
      db.faculty = json.data.faculty || [];
      db.subjects = normalizeSubjectRows(json.data.subjects || []);
      db.subjectfaculty = json.data.subjectfaculty || [];
      db.timetable = json.data.timetable || [];
      db.departments = json.data.departments || [];
      
      updateSystemMode(true);
      populateDepartmentDropdown();
      showToast("Synced database!", "success");
    } else {
      throw new Error(json.message);
    }
  } catch (error) {
    console.error("Sheets connection failed:", error);
    updateSystemMode(false);
    showToast("Sync Failed: " + error.message, "error");
    
    // Fall back to offline mock database
    db = { ...MOCK_DATABASE };
    populateDepartmentDropdown();
  }
}

// --- FILTER CONTROLS ---
function populateDepartmentDropdown() {
  let departments = [];
  
  // Try loading from optional departments sheet first
  if (db.departments && db.departments.length > 0) {
    const firstRowObj = db.departments[0];
    const keys = Object.keys(firstRowObj);
    if (keys.length > 0) {
      const firstColumnHeader = keys[0].trim();
      
      // If the header itself is a department name (like "Computer Science")
      if (firstColumnHeader && 
          firstColumnHeader.toLowerCase() !== "department name" && 
          firstColumnHeader.toLowerCase() !== "department" && 
          firstColumnHeader.toLowerCase() !== "dept" &&
          firstColumnHeader.toLowerCase() !== "deptname" &&
          firstColumnHeader.toLowerCase() !== "name") {
        departments.push(firstColumnHeader);
      }
      
      // Get the row values from this first column
      db.departments.forEach(row => {
        if (!row) return;
        const val = String(row[keys[0]]).trim();
        if (val && val.toLowerCase() !== "major" && val.toLowerCase() !== "minor") {
          departments.push(val);
        }
      });
    }
  } else {
    // Fallback: collect unique departments from classes and faculty lists
    if (db.classes) {
      db.classes.forEach(c => {
        const val = getVal(c, "Department", "Dept");
        if (val) departments.push(val);
      });
    }
    if (db.faculty) {
      db.faculty.forEach(f => {
        const val = getVal(f, "Department", "Dept");
        if (val) departments.push(val);
      });
    }
  }
  
  // Deduplicate list, clean and sort
  departments = [...new Set(departments)];
  departments = departments.filter(d => d && d.trim() !== "").sort();
  
  // Store selected department before clearing
  const selectedDept = elements.selectDept.value;
  
  elements.selectDept.innerHTML = '<option value="">Select Department</option>';
  departments.forEach(dept => {
    const option = document.createElement("option");
    option.value = dept;
    option.textContent = dept;
    elements.selectDept.appendChild(option);
  });
  
  // Reapply previous value if it still exists
  if (departments.includes(selectedDept)) {
    elements.selectDept.value = selectedDept;
  }
  
  handleFilterChange();
}

function handleFilterChange() {
  const sem = elements.selectSem.value;
  const dept = elements.selectDept.value;

  elements.selectClass.innerHTML = '<option value="">Select Class</option>';
  elements.selectClass.disabled = true;
  elements.selectTeacher.innerHTML = '<option value="">Select Teacher</option>';
  elements.selectTeacher.disabled = true;

  if (!dept || (activeFilters.mode === "class" && !sem)) {
    elements.btnLoadClass.disabled = true;
    return;
  }

  if (activeFilters.mode === "class") {
    const filteredClasses = db.classes.filter(c =>
      getVal(c, "Semester").toUpperCase() === sem.toUpperCase() &&
      getVal(c, "Department", "Dept") === dept
    );

    filteredClasses.forEach(c => {
      const option = document.createElement("option");
      option.value = getVal(c, "Class ID", "ClassID", "ID");
      option.textContent = `${getVal(c, "Short Name", "ShortName")} (${getVal(c, "Class Name", "ClassName")})`;
      elements.selectClass.appendChild(option);
    });
    elements.selectClass.disabled = filteredClasses.length === 0;
    elements.btnLoadClass.disabled = !elements.selectClass.value;
  } else {
    const filteredTeachers = db.faculty
      .filter(f => getVal(f, "Department", "Dept") === dept)
      .sort((a, b) => getVal(a, "Faculty Name", "FacultyName", "Name").localeCompare(getVal(b, "Faculty Name", "FacultyName", "Name")));

    filteredTeachers.forEach(f => {
      const option = document.createElement("option");
      const fId = getVal(f, "Faculty ID", "FacultyID", "ID");
      const fName = getVal(f, "Faculty Name", "FacultyName", "Name");
      option.value = fId;
      option.textContent = `${fName} (${fId})`;
      elements.selectTeacher.appendChild(option);
    });
    elements.selectTeacher.disabled = filteredTeachers.length === 0;
    elements.btnLoadClass.disabled = !elements.selectTeacher.value;
  }
}

// Teacher Mode semester grouping: ODD = S1/S3/S5/S7; EVEN = S2/S4/S6/S8.
function matchesTeacherSemesterFilter(rowSemester, filterValue) {
  const semester = String(rowSemester || "").trim().toUpperCase();
  const filter = String(filterValue || "").trim().toUpperCase();
  if (!filter) return true;
  if (filter === "ODD") return ["S1", "S3", "S5", "S7"].includes(semester);
  if (filter === "EVEN") return ["S2", "S4", "S6", "S8"].includes(semester);
  return semester === filter;
}

function teacherSemesterFilterLabel(value) {
  if (value === "ODD") return "Odd Semesters (1, 3, 5, 7)";
  if (value === "EVEN") return "Even Semesters (2, 4, 6, 8)";
  return value || "All Semesters";
}

// --- LOADING TIMETABLE GRID ---
function loadTimetableForSelectedClass() {
  activeFilters.academicYear = elements.selectAY.value;
  activeFilters.semester = elements.selectSem.value;
  activeFilters.department = elements.selectDept.value;
  gridState = {};

  let targetName = "";
  if (activeFilters.mode === "class") {
    activeFilters.classId = elements.selectClass.value;
    const classObj = db.classes.find(c => getVal(c, "Class ID", "ClassID", "ID") === activeFilters.classId);
    targetName = classObj ? getVal(classObj, "Short Name", "ShortName") : activeFilters.classId;

    const entries = db.timetable.filter(t =>
      getVal(t, "Academic Year", "AcademicYear", "Year") === activeFilters.academicYear &&
      getVal(t, "Semester").toUpperCase() === activeFilters.semester.toUpperCase() &&
      getVal(t, "Class", "ClassID", "Class ID") === activeFilters.classId
    );

    entries.forEach(entry => {
      const day = getVal(entry, "Day");
      const periodIdx = PERIOD_DATABASE_MAP.indexOf(getVal(entry, "Period"));
      const subjectCode = getVal(entry, "Subject Code", "SubjectCode");
      if (periodIdx < 0 || !subjectCode) return;
      const names = String(getVal(entry, "Faculty")).split(",").map(x => x.trim()).filter(Boolean);
      const faculty = names.map(name => {
        const match = db.faculty.find(f => getVal(f, "Faculty Name", "FacultyName", "Name").toLowerCase() === name.toLowerCase());
        return match ? getVal(match, "Faculty ID", "FacultyID", "ID") : name;
      });
      gridState[`${day}_${periodIdx}`] = { subjectCode, faculty };
    });
  } else {
    activeFilters.teacherId = elements.selectTeacher.value;
    const facObj = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === activeFilters.teacherId);
    targetName = facObj ? getVal(facObj, "Faculty Name", "FacultyName", "Name") : activeFilters.teacherId;
    const teacherName = targetName.toLowerCase();

    const entries = db.timetable.filter(t => {
      if (getVal(t, "Academic Year", "AcademicYear", "Year") !== activeFilters.academicYear) return false;
      const rowSem = getVal(t, "Semester").toUpperCase();
      if (!matchesTeacherSemesterFilter(rowSem, activeFilters.semester)) return false;
      if (getVal(t, "Department", "Dept") && getVal(t, "Department", "Dept") !== activeFilters.department) return false;
      const facultyNames = String(getVal(t, "Faculty")).toLowerCase().split(",").map(x => x.trim());
      return facultyNames.includes(teacherName) || facultyNames.includes(activeFilters.teacherId.toLowerCase());
    });

    entries.forEach(entry => {
      const day = getVal(entry, "Day");
      const periodIdx = PERIOD_DATABASE_MAP.indexOf(getVal(entry, "Period"));
      const subjectCode = getVal(entry, "Subject Code", "SubjectCode");
      if (periodIdx < 0 || !subjectCode) return;
      gridState[`${day}_${periodIdx}`] = {
        subjectCode,
        semester: getVal(entry, "Semester"),
        classId: getVal(entry, "Class", "ClassID", "Class ID")
      };
    });
  }

  elements.lblCurrentClass.textContent = activeFilters.mode === "teacher"
    ? `${activeFilters.academicYear} | ${teacherSemesterFilterLabel(activeFilters.semester)} | ${targetName}`
    : `${activeFilters.academicYear} | ${activeFilters.semester} | ${targetName}`;
  renderTimetableGrid();
  elements.welcomeScreen.classList.add("hide");
  elements.timetableGridWrapper.classList.remove("hide");
  elements.btnSave.disabled = false;
  elements.btnPrint.disabled = false;
  elements.btnCopyTimetable.disabled = false;
  showToast(`Loaded timetable for ${targetName}`, "success");
}

function renderTimetableGrid() {
  elements.timetableTbody.innerHTML = "";
  
  DAYS.forEach(day => {
    const tr = document.createElement("tr");
    
    // Day Label column
    const tdDay = document.createElement("td");
    tdDay.className = "day-header";
    tdDay.textContent = day;
    tr.appendChild(tdDay);
    
    // Periods 1 to 6
    for (let periodIdx = 0; periodIdx < 5; periodIdx++) {
      const tdCell = document.createElement("td");
      
      // Dynamic div representing interactive cell
      const cellDiv = document.createElement("div");
      cellDiv.className = "timetable-cell";
      cellDiv.dataset.day = day;
      cellDiv.dataset.periodIndex = periodIdx;
      
      const state = gridState[`${day}_${periodIdx}`];
      
      if (state && state.subjectCode) {
        cellDiv.classList.add("assigned");
        
        // Lookup Subject Details
        const subjectObj = db.subjects.find(s => getVal(s, "Subject Code", "SubjectCode") === state.subjectCode);
        const subjectName = subjectObj ? getVal(subjectObj, "Subject Name", "SubjectName") : "Unknown Subject";
        
        // Subject Code label
        const codeSpan = document.createElement("span");
        codeSpan.className = "cell-subject-code";
        codeSpan.textContent = state.subjectCode;
        cellDiv.appendChild(codeSpan);

        if (activeFilters.mode === "teacher" && state.semester) {
          const semesterSpan = document.createElement("span");
          semesterSpan.className = "cell-subject-semester";
          semesterSpan.textContent = state.semester;
          cellDiv.appendChild(semesterSpan);
        }
        
        // Subject Name label
        const nameSpan = document.createElement("span");
        nameSpan.className = "cell-subject-name";
        nameSpan.textContent = subjectName;
        cellDiv.appendChild(nameSpan);
        
        // Faculty Badges (Class Mode) or Class Badges (Teacher Mode)
        let hasConflict = false;
        let conflictDetails = [];
        
        if (activeFilters.mode === "class") {
          const facultyContainer = document.createElement("div");
          facultyContainer.className = "cell-faculty-container";
          
          state.faculty.forEach(facultyId => {
            const facObj = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === facultyId);
            const facName = facObj ? getVal(facObj, "Faculty Name", "FacultyName", "Name") : facultyId;
            
            const badge = document.createElement("span");
            badge.className = "cell-faculty-badge";
            badge.textContent = getInitials(facName);
            badge.title = facName;
            facultyContainer.appendChild(badge);
            
            const conflict = checkGlobalConflict(day, periodIdx, facultyId);
            if (conflict) {
              hasConflict = true;
              conflictDetails.push(`${facName} is also teaching ${conflict.className} (${conflict.subject})`);
            }
          });
          
          cellDiv.appendChild(facultyContainer);
        } else {
          const classContainer = document.createElement("div");
          classContainer.className = "cell-faculty-container";
          
          const classObj = db.classes.find(c => getVal(c, "Class ID", "ClassID", "ID") === state.classId);
          const className = classObj ? getVal(classObj, "Short Name", "ShortName") : state.classId;
          
          const badge = document.createElement("span");
          badge.className = "cell-faculty-badge";
          badge.textContent = className;
          badge.title = classObj ? getVal(classObj, "Class Name", "ClassName") : state.classId;
          badge.style.borderColor = "var(--accent-secondary)";
          badge.style.color = "var(--text-main)";
          classContainer.appendChild(badge);
          
          cellDiv.appendChild(classContainer);
        }
        
        // Visual clash indicator
        if (hasConflict) {
          cellDiv.classList.add("clashed");
          cellDiv.title = conflictDetails.join("\n");
          
          const clashIcon = document.createElement("i");
          clashIcon.className = "cell-clash-indicator";
          clashIcon.setAttribute("data-lucide", "alert-triangle");
          cellDiv.appendChild(clashIcon);
        }
        
      } else {
        // Empty Cell layout
        const addBtn = document.createElement("div");
        addBtn.className = "cell-empty-btn";
        addBtn.innerHTML = '<i data-lucide="plus-circle" style="width:16px;height:16px;"></i> Assign';
        cellDiv.appendChild(addBtn);
      }
      
      // Compact copy/paste controls are available only in Teacher Mode.
      if (activeFilters.mode === "teacher") {
        const cellActions = document.createElement("div");
        cellActions.className = "teacher-cell-actions";

        if (state && state.subjectCode) {
          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "teacher-cell-action-btn teacher-cell-copy-btn";
          copyBtn.title = "Copy this course entry";
          copyBtn.setAttribute("aria-label", "Copy this course entry");
          copyBtn.innerHTML = '<i data-lucide="copy"></i>';
          copyBtn.addEventListener("click", event => {
            event.stopPropagation();
            copyTeacherCell(day, periodIdx);
          });
          cellActions.appendChild(copyBtn);
        }

        if (teacherCellClipboard) {
          const pasteBtn = document.createElement("button");
          pasteBtn.type = "button";
          pasteBtn.className = "teacher-cell-action-btn teacher-cell-paste-btn";
          pasteBtn.title = "Paste copied course entry here";
          pasteBtn.setAttribute("aria-label", "Paste copied course entry here");
          pasteBtn.innerHTML = '<i data-lucide="clipboard-paste"></i>';
          pasteBtn.addEventListener("click", event => {
            event.stopPropagation();
            pasteTeacherCell(day, periodIdx);
          });
          cellActions.appendChild(pasteBtn);
        }

        if (cellActions.childElementCount) cellDiv.appendChild(cellActions);
      }

      // Cell Click event to edit
      cellDiv.addEventListener("click", () => openCellEditModal(day, periodIdx));
      
      tdCell.appendChild(cellDiv);
      tr.appendChild(tdCell);
    }
    
    elements.timetableTbody.appendChild(tr);
  });
  
  // Refresh newly inserted icons
  lucide.createIcons();
}

// Copy/paste a complete Teacher Mode course entry between timetable cells.
function copyTeacherCell(day, periodIdx) {
  const source = gridState[`${day}_${periodIdx}`];
  if (!source || !source.subjectCode) {
    showToast("There is no course entry in this cell to copy.", "warning");
    return;
  }
  teacherCellClipboard = { ...source };
  renderTimetableGrid();
  showToast(`Copied ${source.subjectCode}. Select Paste in another cell.`, "success");
}

function pasteTeacherCell(day, periodIdx) {
  if (!teacherCellClipboard || !teacherCellClipboard.subjectCode) {
    showToast("Copy a course entry first.", "warning");
    return;
  }
  const destinationKey = `${day}_${periodIdx}`;
  gridState[destinationKey] = { ...teacherCellClipboard };
  renderTimetableGrid();
  showToast(`Pasted ${teacherCellClipboard.subjectCode} into ${day}, Hour ${periodIdx + 1}.`, "success");
}

// Utility: extract name initials (e.g. Dr. Susan George -> S.G.)
function getInitials(name) {
  if (!name) return "";

  let cleanName = name
    // Remove titles with their dots
    .replace(/\b(Dr|Prof|Mr|Mrs|Ms|Sr)\.?\s*/gi, "")
    // Remove any remaining dots
    .replace(/\./g, "")
    .trim();

  const parts = cleanName.split(/\s+/);

  return parts
    .map(part => part[0])
    .join("")
    .toUpperCase();
}

// --- CELL EDIT POPUP MODAL ---
function openCellEditModal(day, periodIndex) {
  currentEditingCell.day = day;
  currentEditingCell.periodIndex = periodIndex;
  elements.cellEditSubtitle.textContent = `${day} - Hour ${periodIndex + 1} (${getTimeString(periodIndex)})`;
  const state = gridState[`${day}_${periodIndex}`];

  if (activeFilters.mode === "class") {
    elements.teacherCellSemesterGroup.classList.add("hide");
    elements.teacherCellProgrammeGroup.classList.add("hide");
    elements.facultyAssignmentSection.classList.remove("hide");
    const filteredSubjects = db.subjects.filter(s =>
      getVal(s, "Department", "Dept") === activeFilters.department &&
      getVal(s, "Semester").toUpperCase() === activeFilters.semester.toUpperCase()
    );
    fillSubjectDropdown(filteredSubjects);
    if (state && state.subjectCode) {
      elements.cellSelectSubject.value = state.subjectCode;
      populateFacultySelectors(state.subjectCode);
      elements.cellSelectFaculty1.value = (state.faculty || [])[0] || "";
      elements.chkTwoFaculty.checked = (state.faculty || []).length > 1;
      elements.faculty2Wrapper.classList.toggle("hide", !elements.chkTwoFaculty.checked);
      elements.cellSelectFaculty2.value = (state.faculty || [])[1] || "";
    } else {
      resetFacultyControls();
    }
  } else {
    elements.facultyAssignmentSection.classList.add("hide");
    elements.teacherCellSemesterGroup.classList.remove("hide");
    elements.teacherCellProgrammeGroup.classList.remove("hide");
    elements.teacherCellSemester.value = state?.semester || (/^S[1-8]$/.test(activeFilters.semester) ? activeFilters.semester : "");
    elements.teacherCellProgramme.value = state?.programme || "";
    elements.cellSelectSubject.innerHTML = '<option value="">Select semester and programme first</option>';
    elements.cellSelectSubject.disabled = true;
    if (state?.subjectCode) {
      const subject = db.subjects.find(s => getVal(s, "Subject Code", "SubjectCode") === state.subjectCode);
      const category = getVal(subject, "Category", "Course Category").trim().toUpperCase();
      elements.teacherCellProgramme.value = category === "MSC" ? "PG" : "UG";
      populateTeacherCellSubjects();
      elements.cellSelectSubject.value = state.subjectCode;
    }
  }
  elements.dialogClashWarning.classList.add("hide");
  openModal(elements.modalCellEdit);
}

function fillSubjectDropdown(subjects) {
  elements.cellSelectSubject.innerHTML = '<option value="">-- Clear Hour (Free Hour) --</option>';
  subjects.forEach(subject => {
    const code = getVal(subject, "Subject Code", "SubjectCode");
    const name = getVal(subject, "Subject Name", "SubjectName");
    const category = getVal(subject, "Category", "Course Category");
    const option = document.createElement("option");
    option.value = code;
    option.textContent = `[${code}] ${name} (${category})`;
    elements.cellSelectSubject.appendChild(option);
  });
  elements.cellSelectSubject.disabled = false;
}

function resetFacultyControls() {
  elements.cellSelectSubject.value = "";
  elements.chkTwoFaculty.checked = false;
  elements.faculty2Wrapper.classList.add("hide");
  elements.cellSelectFaculty1.innerHTML = '<option value="">Select Primary Teacher</option>';
  elements.cellSelectFaculty2.innerHTML = '<option value="">Select Secondary Teacher</option>';
}

function populateTeacherCellSubjects() {
  const semester = elements.teacherCellSemester.value;
  const programme = elements.teacherCellProgramme.value;
  if (!semester || !programme) {
    elements.cellSelectSubject.innerHTML = '<option value="">Select semester and programme first</option>';
    elements.cellSelectSubject.disabled = true;
    return;
  }

  const teacher = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === activeFilters.teacherId);
  const department = teacher ? getVal(teacher, "Department", "Dept") : activeFilters.department;
  const subjects = db.subjects.filter(subject => {
    const subjectDepartment = getVal(subject, "Department", "Dept");
    const subjectSemester = getVal(subject, "Semester").toUpperCase();
    const category = getVal(subject, "Category", "Course Category").trim().toUpperCase();
    return subjectDepartment === department && subjectSemester === semester.toUpperCase() &&
      (programme === "PG" ? category === "MSC" : category !== "MSC");
  }).sort((a, b) => getVal(a, "Subject Name", "SubjectName").localeCompare(getVal(b, "Subject Name", "SubjectName")));

  fillSubjectDropdown(subjects);
  if (!subjects.length) {
    elements.cellSelectSubject.innerHTML = '<option value="">No matching courses found</option>';
    elements.cellSelectSubject.disabled = true;
  }
}

function handleSubjectSelectionInDialog() {
  const subjectCode = elements.cellSelectSubject.value;
  
  if (!subjectCode) {
    elements.facultyAssignmentSection.classList.add("hide");
    elements.dialogClashWarning.classList.add("hide");
    return;
  }
  
  if (activeFilters.mode === "class") {
    elements.facultyAssignmentSection.classList.remove("hide");
    populateFacultySelectors(subjectCode);
    checkForSchedulingClashes();
  } else {
    elements.facultyAssignmentSection.classList.add("hide");
    elements.dialogClashWarning.classList.add("hide");
  }
}

function populateFacultySelectors(subjectCode) {
  // Populate with all teachers in this department, sorted alphabetically by name
  const filteredFaculty = db.faculty
    .filter(f => getVal(f, "Department", "Dept") === activeFilters.department)
    .sort((a, b) => {
      const nameA = getVal(a, "Faculty Name", "FacultyName", "Name").toLowerCase();
      const nameB = getVal(b, "Faculty Name", "FacultyName", "Name").toLowerCase();
      return nameA.localeCompare(nameB);
    });
  
  // Fill Primary Selector
  elements.cellSelectFaculty1.innerHTML = '<option value="">Select Primary Teacher</option>';
  filteredFaculty.forEach(f => {
    const option = document.createElement("option");
    const fId = getVal(f, "Faculty ID", "FacultyID", "ID");
    const fName = getVal(f, "Faculty Name", "FacultyName", "Name");
    option.value = fId;
    option.textContent = `${fName} (${fId})`;
    elements.cellSelectFaculty1.appendChild(option);
  });
  
  // Fill Secondary Selector
  elements.cellSelectFaculty2.innerHTML = '<option value="">Select Secondary Teacher</option>';
  filteredFaculty.forEach(f => {
    const option = document.createElement("option");
    const fId = getVal(f, "Faculty ID", "FacultyID", "ID");
    const fName = getVal(f, "Faculty Name", "FacultyName", "Name");
    option.value = fId;
    option.textContent = `${fName} (${fId})`;
    elements.cellSelectFaculty2.appendChild(option);
  });
}

function toggleSecondFacultyField() {
  if (elements.chkTwoFaculty.checked) {
    elements.faculty2Wrapper.classList.remove("hide");
  } else {
    elements.faculty2Wrapper.classList.add("hide");
    elements.cellSelectFaculty2.value = "";
  }
  checkForSchedulingClashes();
}

// --- REAL-TIME SCHEDULING CONFLICT CHECKER ---
function checkGlobalConflict(day, periodIdx, facultyId) {
  if (!facultyId) return null;
  
  const periodDbStr = PERIOD_DATABASE_MAP[periodIdx];
  
  // Filter global database for a match
  const clash = db.timetable.find(t => 
    getVal(t, "Academic Year", "AcademicYear", "Year") === activeFilters.academicYear &&
    getVal(t, "Day") === day &&
    getVal(t, "Period") === periodDbStr &&
    getVal(t, "Class", "ClassID", "Class ID") !== activeFilters.classId &&
    String(getVal(t, "Faculty")).split(",").map(f => f.trim()).includes(facultyId)
  );
  
  if (clash) {
    const clashClassId = getVal(clash, "Class", "ClassID", "Class ID");
    const matchingClassObj = db.classes.find(c => getVal(c, "Class ID", "ClassID", "ID") === clashClassId);
    const className = matchingClassObj ? getVal(matchingClassObj, "Short Name", "ShortName") : clashClassId;
    
    return {
      className: className,
      subject: getVal(clash, "Subject Code", "SubjectCode")
    };
  }
  
  return null;
}

function checkGlobalClassConflict(day, periodIdx, classId) {
  if (!classId) return null;
  
  const periodDbStr = PERIOD_DATABASE_MAP[periodIdx];
  
  const clash = db.timetable.find(t => 
    getVal(t, "Academic Year", "AcademicYear", "Year") === activeFilters.academicYear &&
    getVal(t, "Semester") === activeFilters.semester &&
    getVal(t, "Day") === day &&
    getVal(t, "Period") === periodDbStr &&
    getVal(t, "Class", "ClassID", "Class ID") === classId &&
    !String(getVal(t, "Faculty")).split(",").map(f => f.trim()).includes(activeFilters.teacherId)
  );
  
  if (clash) {
    const facId = String(getVal(clash, "Faculty")).split(",")[0].trim();
    const facObj = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === facId);
    const facName = facObj ? getVal(facObj, "Faculty Name", "FacultyName", "Name") : facId;
    return {
      teacherName: facName,
      subject: getVal(clash, "Subject Code", "SubjectCode")
    };
  }
  
  return null;
}

// Warn HOD in edit window
function checkForSchedulingClashes() {
  if (activeFilters.mode === "teacher") {
    elements.dialogClashWarning.classList.add("hide");
    return;
  }

  const f1 = elements.cellSelectFaculty1.value;
  const f2 = elements.cellSelectFaculty2.value;
  const day = currentEditingCell.day;
  const periodIdx = currentEditingCell.periodIndex;
  
  let conflicts = [];
  
  const clash1 = checkGlobalConflict(day, periodIdx, f1);
  if (clash1) {
    const facObj = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === f1);
    const facName = facObj ? getVal(facObj, "Faculty Name", "FacultyName", "Name") : f1;
    conflicts.push(`<b>${facName}</b> is already assigned to <b>${clash1.className}</b> (${clash1.subject})`);
  }
  
  if (elements.chkTwoFaculty.checked && f2) {
    const clash2 = checkGlobalConflict(day, periodIdx, f2);
    if (clash2) {
      const facObj = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === f2);
      const facName = facObj ? getVal(facObj, "Faculty Name", "FacultyName", "Name") : f2;
      conflicts.push(`<b>${facName}</b> is already assigned to <b>${clash2.className}</b> (${clash2.subject})`);
    }
  }
  
  if (conflicts.length > 0) {
    elements.dialogClashMsg.innerHTML = conflicts.join("<br><br>");
    elements.dialogClashWarning.classList.remove("hide");
  } else {
    elements.dialogClashWarning.classList.add("hide");
  }
}

// --- APPLY CELL CHANGES ---
function resolveClassIdForTeacherSubject(subjectCode, semester) {
  const normalizedCode = String(subjectCode || "").trim().toUpperCase();
  const normalizedSemester = String(semester || "").trim().toUpperCase();

  const subject = db.subjects.find(s =>
    getVal(s, "Subject Code", "SubjectCode").trim().toUpperCase() === normalizedCode
  );

  if (!subject) {
    console.warn(`Subject not found while resolving class: ${subjectCode}`);
    return "";
  }

  const department = getVal(subject, "Department", "Dept");
  const category = getVal(subject, "Category", "Course Category").trim().toUpperCase();

  let matches = db.classes.filter(c =>
    getVal(c, "Department", "Dept") === department &&
    getVal(c, "Semester").trim().toUpperCase() === normalizedSemester
  );

  // Where a department has both UG and PG classes in the same semester,
  // use the course category to distinguish them instead of taking matches[0].
  if (category === "MSC") {
    matches = matches.filter(c =>
      /msc|m\.?sc/i.test(getVal(c, "Class Name", "ClassName", "Short Name", "ShortName"))
    );
  } else {
    const ugMatches = matches.filter(c =>
      !/msc|m\.?sc/i.test(getVal(c, "Class Name", "ClassName", "Short Name", "ShortName"))
    );
    if (ugMatches.length) matches = ugMatches;
  }

  // Never guess when more than one class remains. An empty Class ID is safer
  // than silently assigning a course to an unrelated class.
  if (matches.length !== 1) {
    if (matches.length > 1) {
      console.warn(`Multiple classes match ${subjectCode} (${department}, ${semester}). Add an explicit Class ID mapping.`);
    } else {
      console.warn(`No class found for ${subjectCode} (${department}, ${semester}).`);
    }
    return "";
  }

  return getVal(matches[0], "Class ID", "ClassID", "ID");
}

function applyCellEditToGrid() {
  const day = currentEditingCell.day;
  const periodIdx = currentEditingCell.periodIndex;
  const subjectCode = elements.cellSelectSubject.value;
  const key = `${day}_${periodIdx}`;

  if (!subjectCode) {
    delete gridState[key];
  } else if (activeFilters.mode === "class") {
    const f1 = elements.cellSelectFaculty1.value;
    const f2 = elements.cellSelectFaculty2.value;
    if (!f1) {
      showToast("Please assign at least a Primary Teacher.", "warning");
      return;
    }
    const assignedFaculty = [f1];
    if (elements.chkTwoFaculty.checked && f2) {
      if (f1 === f2) {
        showToast("Primary and Secondary faculty cannot be the same person.", "warning");
        return;
      }
      assignedFaculty.push(f2);
    }
    gridState[key] = { subjectCode, faculty: assignedFaculty };
  } else {
    const semester = elements.teacherCellSemester.value;
    const programme = elements.teacherCellProgramme.value;
    if (!semester || !programme) {
      showToast("Please select the semester and UG/PG programme.", "warning");
      return;
    }
    const subject = db.subjects.find(s => getVal(s, "Subject Code", "SubjectCode") === subjectCode);
    const category = getVal(subject, "Category", "Course Category").trim().toUpperCase();
    if ((programme === "PG" && category !== "MSC") || (programme === "UG" && category === "MSC")) {
      showToast("The selected course does not match the selected programme.", "warning");
      return;
    }
    gridState[key] = {
      subjectCode,
      semester,
      programme,
      classId: resolveClassIdForTeacherSubject(subjectCode, semester)
    };
  }

  renderTimetableGrid();
  closeModal(elements.modalCellEdit);
}

function clearCellInGrid() {
  const day = currentEditingCell.day;
  const periodIdx = currentEditingCell.periodIndex;
  
  delete gridState[`${day}_${periodIdx}`];
  renderTimetableGrid();
  closeModal(elements.modalCellEdit);
}

// --- CLONE/COPY TIMETABLE ---
function openCopyModal() {
  const modalLabel = document.querySelector("#modal-copy .modal-desc");
  const modalTitle = document.querySelector("#modal-copy h3");
  
  if (activeFilters.mode === "class") {
    modalTitle.innerHTML = '<i data-lucide="copy"></i> Copy Class Timetable';
    modalLabel.textContent = "Copy another class's timetable into the current class. This will overwrite the unsaved grid cells below.";
    
    // Populate copy dropdown with other classes in the SAME department
    const otherClasses = db.classes.filter(c => 
      getVal(c, "Department", "Dept") === activeFilters.department && 
      getVal(c, "Class ID", "ClassID", "ID") !== activeFilters.classId
    );
    
    elements.selectCopySource.innerHTML = '<option value="">Select Source Class</option>';
    if (otherClasses.length > 0) {
      otherClasses.forEach(c => {
        const option = document.createElement("option");
        option.value = getVal(c, "Class ID", "ClassID", "ID");
        option.textContent = `${getVal(c, "Short Name", "ShortName")} (${getVal(c, "Class Name", "ClassName")})`;
        elements.selectCopySource.appendChild(option);
      });
      elements.selectCopySource.disabled = false;
    } else {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No sibling classes found in department";
      elements.selectCopySource.appendChild(option);
      elements.selectCopySource.disabled = true;
    }
  } else {
    modalTitle.innerHTML = '<i data-lucide="copy"></i> Copy Teacher Timetable';
    modalLabel.textContent = "Copy another teacher's timetable into the current teacher. This will overwrite the unsaved grid cells below.";
    
    // Populate copy dropdown with other teachers in the SAME department
    const otherTeachers = db.faculty.filter(f => 
      getVal(f, "Department", "Dept") === activeFilters.department && 
      getVal(f, "Faculty ID", "FacultyID", "ID") !== activeFilters.teacherId
    );
    
    elements.selectCopySource.innerHTML = '<option value="">Select Source Teacher</option>';
    if (otherTeachers.length > 0) {
      otherTeachers.forEach(f => {
        const option = document.createElement("option");
        const fId = getVal(f, "Faculty ID", "FacultyID", "ID");
        const fName = getVal(f, "Faculty Name", "FacultyName", "Name");
        option.value = fId;
        option.textContent = `${fName} (${fId})`;
        elements.selectCopySource.appendChild(option);
      });
      elements.selectCopySource.disabled = false;
    } else {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No other teachers found in department";
      elements.selectCopySource.appendChild(option);
      elements.selectCopySource.disabled = true;
    }
  }
  
  elements.btnConfirmCopy.disabled = true;
  openCopyModalOverlay();
}

function openCopyModalOverlay() {
  openModal(elements.modalCopy);
  lucide.createIcons();
}

function executeCopyTimetable() {
  const sourceId = elements.selectCopySource.value;
  if (!sourceId) return;
  
  let sourceEntries = [];
  
  if (activeFilters.mode === "class") {
    // Find entries belonging to source class
    sourceEntries = db.timetable.filter(t => 
      getVal(t, "Academic Year", "AcademicYear", "Year") === activeFilters.academicYear &&
      getVal(t, "Semester") === activeFilters.semester &&
      getVal(t, "Class", "ClassID", "Class ID") === sourceId
    );
  } else {
    // Find entries belonging to source teacher
    sourceEntries = db.timetable.filter(t => 
      getVal(t, "Academic Year", "AcademicYear", "Year") === activeFilters.academicYear &&
      matchesTeacherSemesterFilter(getVal(t, "Semester"), activeFilters.semester) &&
      String(getVal(t, "Faculty")).split(",").map(f => f.trim()).includes(sourceId)
    );
  }
  
  if (sourceEntries.length === 0) {
    showToast("Selected source has no saved timetable entries to copy.", "warning");
    closeModal(elements.modalCopy);
    return;
  }
  
  // Overwrite local grid state
  gridState = {};
  sourceEntries.forEach(entry => {
    const day = getVal(entry, "Day");
    const dbPeriod = getVal(entry, "Period");
    const periodIdx = PERIOD_DATABASE_MAP.indexOf(dbPeriod);
    
    if (periodIdx !== -1) {
      if (activeFilters.mode === "class") {
        let facultyList = [];
        const entryFaculty = getVal(entry, "Faculty");
        if (entryFaculty) {
          const items = String(entryFaculty).split(",").map(f => f.trim()).filter(f => f !== "");
          facultyList = items.map(item => {
            const matchedFaculty = db.faculty.find(f => getVal(f, "Faculty Name", "FacultyName", "Name").toLowerCase() === item.toLowerCase());
            return matchedFaculty ? getVal(matchedFaculty, "Faculty ID", "FacultyID", "ID") : item;
          });
        }
        gridState[`${day}_${periodIdx}`] = {
          subjectCode: getVal(entry, "Subject Code", "SubjectCode"),
          faculty: facultyList
        };
      } else {
        const subjectCode = getVal(entry, "Subject Code", "SubjectCode");
        const subject = db.subjects.find(s => getVal(s, "Subject Code", "SubjectCode") === subjectCode);
        const category = getVal(subject, "Category", "Course Category").toUpperCase();
        gridState[`${day}_${periodIdx}`] = {
          subjectCode,
          semester: getVal(entry, "Semester"),
          programme: category === "MSC" ? "PG" : "UG",
          classId: getVal(entry, "Class", "ClassID", "Class ID")
        };
      }
    }
  });
  
  renderTimetableGrid();
  closeModal(elements.modalCopy);
  showToast("Copied layout. Remember to review conflicts and click Save.", "success");
}

// --- SAVE TIMETABLE ---
async function saveTimetableToSheets() {
  elements.btnSave.disabled = true;
  elements.btnSave.innerHTML = '<i class="spin-icon" data-lucide="loader-2"></i> Saving...';
  lucide.createIcons();

  const teacher = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === activeFilters.teacherId);
  const teacherName = teacher ? getVal(teacher, "Faculty Name", "FacultyName", "Name") : activeFilters.teacherId;
  const allRows = [];
  const payloads = [];

  if (activeFilters.mode === "class") {
    for (let periodIdx = 0; periodIdx < PERIOD_DATABASE_MAP.length; periodIdx++) {
      DAYS.forEach(day => {
        const cell = gridState[`${day}_${periodIdx}`];
        const subject = cell?.subjectCode
          ? db.subjects.find(s => getVal(s, "Subject Code", "SubjectCode") === cell.subjectCode)
          : null;
        const faculty = (cell?.faculty || []).map(id => {
          const f = db.faculty.find(x => getVal(x, "Faculty ID", "FacultyID", "ID") === id);
          return f ? getVal(f, "Faculty Name", "FacultyName", "Name") : id;
        }).join(", ");
        allRows.push({
          academicYear: activeFilters.academicYear,
          semester: activeFilters.semester,
          day,
          period: PERIOD_DATABASE_MAP[periodIdx],
          subjectCode: cell?.subjectCode || "",
          subjectName: getVal(subject, "Subject Name", "SubjectName"),
          category: getVal(subject, "Category", "Course Category"),
          department: getVal(subject, "Department", "Dept") || activeFilters.department,
          faculty,
          classId: activeFilters.classId
        });
      });
    }
    payloads.push({
      academicYear: activeFilters.academicYear,
      semester: activeFilters.semester,
      mode: "class",
      targetId: activeFilters.classId,
      entries: allRows
    });
  } else {
    // Preserve the existing Apps Script contract: one request per semester.
    // Include previously saved semesters as well, so clearing a semester's last
    // assignment also clears its old rows at the backend.
    const teacherNameLower = teacherName.toLowerCase();
    const savedSemesters = db.timetable.filter(row => {
      if (getVal(row, "Academic Year", "AcademicYear", "Year") !== activeFilters.academicYear) return false;
      const names = String(getVal(row, "Faculty")).toLowerCase().split(",").map(x => x.trim());
      return names.includes(teacherNameLower) || names.includes(activeFilters.teacherId.toLowerCase());
    }).map(row => getVal(row, "Semester").toUpperCase()).filter(Boolean);
    const editedSemesters = Object.values(gridState).filter(cell => cell?.subjectCode)
      .map(cell => String(cell.semester || "").toUpperCase()).filter(Boolean);
    const semesters = [...new Set([...savedSemesters, ...editedSemesters])].sort();

    if (!semesters.length) {
      showToast("There are no timetable entries to save. Assign at least one hour first.", "warning");
      elements.btnSave.disabled = false;
      elements.btnSave.innerHTML = '<i data-lucide="save"></i> Save to Sheets';
      lucide.createIcons();
      return;
    }

    semesters.forEach(semester => {
      const semesterRows = [];
      DAYS.forEach(day => {
        for (let periodIdx = 0; periodIdx < PERIOD_DATABASE_MAP.length; periodIdx++) {
          const cell = gridState[`${day}_${periodIdx}`];
          const belongsToSemester = cell?.subjectCode && String(cell.semester).toUpperCase() === semester;
          const subject = belongsToSemester
            ? db.subjects.find(s => getVal(s, "Subject Code", "SubjectCode") === cell.subjectCode)
            : null;
          const row = {
            academicYear: activeFilters.academicYear,
            semester,
            day,
            period: PERIOD_DATABASE_MAP[periodIdx],
            subjectCode: belongsToSemester ? cell.subjectCode : "",
            subjectName: getVal(subject, "Subject Name", "SubjectName"),
            category: getVal(subject, "Category", "Course Category"),
            department: getVal(subject, "Department", "Dept") || activeFilters.department,
            faculty: teacherName,
            classId: belongsToSemester ? (cell.classId || resolveClassIdForTeacherSubject(cell.subjectCode, semester)) : ""
          };
          semesterRows.push(row);
          allRows.push(row);
        }
      });
      payloads.push({
        academicYear: activeFilters.academicYear,
        semester,
        mode: "teacher",
        targetId: teacherName,
        entries: semesterRows
      });
    });
  }

  try {
    // Sequential requests avoid simultaneous delete/insert operations against the same sheet.
    for (const payload of payloads) {
      const response = await fetch(config.apiUrl, {
        method: "POST",
        mode: "cors",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify(payload)
      });
      const json = await response.json();
      if (!response.ok || json.status !== "success") {
        throw new Error(json.message || `HTTP ${response.status} while saving ${payload.semester}`);
      }
    }

    clearLocalTimetableMemory();
    allRows.filter(row => row.subjectCode).forEach(entry => {
      db.timetable.push({
        "Academic Year": entry.academicYear,
        "Semester": entry.semester,
        "Department": entry.department,
        "Class": entry.classId,
        "Day": entry.day,
        "Period": entry.period,
        "Subject Code": entry.subjectCode,
        "Subject Name": entry.subjectName,
        "Category": entry.category,
        "Faculty": entry.faculty
      });
    });
    showToast("Timetable saved successfully!", "success");
    renderTimetableGrid();
  } catch (error) {
    console.error("Timetable save failed:", error);
    showToast(`Save failed: ${error.message}. Check the Apps Script save response.`, "error");
  } finally {
    elements.btnSave.disabled = false;
    elements.btnSave.innerHTML = '<i data-lucide="save"></i> Save to Sheets';
    lucide.createIcons();
  }
}

function clearLocalTimetableMemory() {
  const facObj = db.faculty.find(f => getVal(f, "Faculty ID", "FacultyID", "ID") === activeFilters.teacherId);
  const teacherName = facObj ? getVal(facObj, "Faculty Name", "FacultyName", "Name").toLowerCase() : "";
  db.timetable = db.timetable.filter(t => {
    const sameYear = getVal(t, "Academic Year", "AcademicYear", "Year") === activeFilters.academicYear;
    if (!sameYear) return true;
    if (activeFilters.mode === "class") {
      return getVal(t, "Semester").toUpperCase() !== activeFilters.semester.toUpperCase() ||
        getVal(t, "Class", "ClassID", "Class ID") !== activeFilters.classId;
    }
    const facultyValues = String(getVal(t, "Faculty")).toLowerCase().split(",").map(x => x.trim());
    return !(facultyValues.includes(teacherName) || facultyValues.includes(activeFilters.teacherId.toLowerCase()));
  });
}

function saveLocallyToMock(entriesToSend) {
  clearLocalTimetableMemory();
  entriesToSend.filter(entry => entry.subjectCode).forEach(entry => {
    db.timetable.push({
      "Academic Year": entry.academicYear || activeFilters.academicYear,
      "Semester": entry.semester,
      "Department": entry.department,
      "Class": entry.classId,
      "Day": entry.day,
      "Period": entry.period,
      "Subject Code": entry.subjectCode,
      "Subject Name": entry.subjectName,
      "Category": entry.category,
      "Faculty": entry.faculty
    });
  });
  renderTimetableGrid();
}

// --- DIALOG MODAL HELPERS ---
function openModal(modalEl) {
  modalEl.classList.add("show");
}

function closeModal(modalEl) {
  modalEl.classList.remove("show");
}

// --- TIME FORMATTING HELPER ---
function getTimeString(index) {
  const times = [
    "10:00 - 10:55",
    "11:05 - 12:00",
    "12:05 - 01:00",
    "01:40 - 02:35",
    "02:45 - 03:40"
  ];
  return times[index] || "";
}

// --- TOAST NOTIFICATIONS ---
function showToast(message, type = "success") {
  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  
  let icon = "info";
  if (type === "success") icon = "check-circle";
  if (type === "error") icon = "alert-circle";
  if (type === "warning") icon = "help-circle";
  
  toast.innerHTML = `
    <i data-lucide="${icon}"></i>
    <span class="toast-msg">${message}</span>
  `;
  
  elements.toastContainer.appendChild(toast);
  lucide.createIcons();
  
  setTimeout(() => toast.classList.add("show"), 10);
  
  setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}
