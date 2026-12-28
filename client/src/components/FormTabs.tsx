import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";

interface FormTabsProps {
  formId: string;
  formName: string;
  headerRight?: ReactNode;
}

export function FormTabs({ formId, formName, headerRight }: FormTabsProps) {
  return (
    <div>
      <div className="form-header-row">
        <div>
          <Link to="/forms" className="back-link">
            All forms
          </Link>
          <h1 className="page-title">{formName}</h1>
        </div>
        {headerRight ? <div>{headerRight}</div> : null}
      </div>

      <nav className="tabs" aria-label="Form sections">
        <NavLink
          to={`/forms/${formId}/submissions`}
          className={({ isActive }) =>
            isActive ? "tab-link active" : "tab-link"
          }
        >
          Submissions
        </NavLink>
        <NavLink
          to={`/forms/${formId}/setup`}
          className={({ isActive }) =>
            isActive ? "tab-link active" : "tab-link"
          }
        >
          Setup
        </NavLink>
        <NavLink
          to={`/forms/${formId}/settings`}
          className={({ isActive }) =>
            isActive ? "tab-link active" : "tab-link"
          }
        >
          Settings
        </NavLink>
      </nav>
    </div>
  );
}
