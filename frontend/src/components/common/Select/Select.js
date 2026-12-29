import { useId } from "react";
import "./Select.css";

const Select = ({ label, id, name, options, ...props }) => {
  const generatedId = useId();
  const selectId = id || name || generatedId;

  return (
    <div className="form-group">
      {label && (
        <label htmlFor={selectId} className="form-label">
          {label}
        </label>
      )}
      <select id={selectId} name={name} className="form-select" {...props}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
};

export default Select;
