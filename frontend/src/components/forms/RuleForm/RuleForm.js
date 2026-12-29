import React, { useState, useEffect } from "react";
import PropTypes from "prop-types";
import { FiPlus, FiTrash2 } from "react-icons/fi";
import { Input, Select, Checkbox as CheckboxComponent, Button } from "../../common";
import { PROTOCOL_OPTIONS, HTTP_VERSION_OPTIONS, HEADER_PRESETS } from "../../../utils/constants";
import { aclAPI } from "../../../utils/api";
import { toErrorString } from "../../../utils/errors";
import { isHeaderList } from "../../../utils/ruleFields";
import "./RuleForm.css";

const RuleForm = ({
  fields,
  onChange,
  onSubmit,
  onCancel,
  onOpenAclManager,
  aclVersion = 0,
  editingRule = null,
  loading = false,
  error = null,
}) => {
  const [showJsonView, setShowJsonView] = useState(false);
  const [aclProfiles, setAclProfiles] = useState([]);
  const [aclLoading, setAclLoading] = useState(true);
  const [aclFetchError, setAclFetchError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setAclLoading(true);
    setAclFetchError(null);
    aclAPI.getAll()
      .then((res) => { if (!cancelled) setAclProfiles(res.data?.data?.entries || []); })
      .catch((err) => {
        if (!cancelled) {
          setAclProfiles([]);
          setAclFetchError(toErrorString(err, "Failed to load ACL profiles"));
        }
      })
      .finally(() => { if (!cancelled) setAclLoading(false); });
    return () => { cancelled = true; };
  }, [aclVersion]);
  const [customHeadersText, setCustomHeadersText] = useState(JSON.stringify(fields.customize_headers || [], null, 2));

  // The rule's own profile stays in the list even when the list couldn't be loaded.
  // Otherwise the form would show "None" for a restricted rule.
  const profileOptions = aclProfiles.map((p) => ({ value: p.UUID, label: p.name }));
  if (fields.acl && !profileOptions.some((option) => option.value === fields.acl)) {
    profileOptions.push({ value: fields.acl, label: aclLoading || aclFetchError ? "Current profile (name not available)" : "Deleted profile (please choose another)" });
  }

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    onChange({
      ...fields,
      [name]: type === "checkbox" ? checked : type === "number" ? parseInt(value) || 0 : value,
    });
  };

  const handleHeaderChange = (index, field, value) => {
    const newHeaders = [...(fields.customize_headers || [])];
    newHeaders[index] = { ...newHeaders[index], [field]: value };
    onChange({ ...fields, customize_headers: newHeaders });
    setCustomHeadersText(JSON.stringify(newHeaders, null, 2));
  };

  const addHeader = () => {
    const newHeaders = [...(fields.customize_headers || []), { name: "", value: "" }];
    onChange({ ...fields, customize_headers: newHeaders });
    setCustomHeadersText(JSON.stringify(newHeaders, null, 2));
  };

  const removeHeader = (index) => {
    const newHeaders = (fields.customize_headers || []).filter((_, i) => i !== index);
    onChange({ ...fields, customize_headers: newHeaders });
    setCustomHeadersText(JSON.stringify(newHeaders, null, 2));
  };

  const addPresetHeader = (preset) => {
    const newHeaders = [...(fields.customize_headers || []), { name: preset.name, value: preset.value }];
    onChange({ ...fields, customize_headers: newHeaders });
    setCustomHeadersText(JSON.stringify(newHeaders, null, 2));
  };

  const toggleJsonView = () => {
    if (!showJsonView) {
      setCustomHeadersText(JSON.stringify(fields.customize_headers || [], null, 2));
    } else {
      try {
        const parsed = JSON.parse(customHeadersText);
        if (isHeaderList(parsed)) {
          onChange({ ...fields, customize_headers: parsed });
        }
      } catch {
        // Invalid JSON - keep current headers
      }
    }
    setShowJsonView(!showJsonView);
  };

  const handleJsonChange = (e) => {
    setCustomHeadersText(e.target.value);
    try {
      const parsed = JSON.parse(e.target.value);
      if (isHeaderList(parsed)) {
        onChange({ ...fields, customize_headers: parsed });
      }
    } catch {
      // Invalid JSON - user is still typing
    }
  };

  const handleJsonBlur = () => {
    try {
      const parsed = JSON.parse(customHeadersText);
      if (isHeaderList(parsed)) {
        onChange({ ...fields, customize_headers: parsed });
        setCustomHeadersText(JSON.stringify(parsed, null, 2));
      }
    } catch {
      // Reset to current headers on invalid JSON
      setCustomHeadersText(JSON.stringify(fields.customize_headers || [], null, 2));
    }
  };

  // Give focus back to the row that opened the form.
  const editingId = editingRule?.id;
  useEffect(() => {
    if (!editingId) return undefined;
    return () => document.getElementById(`edit-rule-${editingId}`)?.focus();
  }, [editingId]);

  return (
    <form className="rule-form" onSubmit={onSubmit} aria-labelledby="rule-form-title">
      <div className="rule-form-fields">
        <h2 id="rule-form-title">{editingRule ? "Edit rule" : "New rule"}</h2>

        {error && (
          <div className="form-message" role="alert">
            {error}
          </div>
        )}

        <Input
          label="Name"
          name="description"
          value={fields.description}
          onChange={handleChange}
          required
          autoFocus
          autoComplete="off"
        />

        <fieldset className="rule-form-group">
          <legend>Frontend</legend>
          <p className="form-help">The address people open</p>
          <div className="rule-form-address">
            <Select
              label="Protocol"
              name="frontend_protocol"
              value={fields.frontend_protocol}
              onChange={handleChange}
              options={PROTOCOL_OPTIONS}
            />
            <Input
              label="Host"
              name="frontend_fqdn"
              value={fields.frontend_fqdn}
              onChange={handleChange}
              required
              placeholder="app.example.com"
              autoCapitalize="none"
              spellCheck="false"
            />
            <Input
              label="Port"
              name="frontend_port"
              type="number"
              value={fields.frontend_port}
              onChange={handleChange}
              required
              min="1"
              max="65535"
            />
          </div>
          <CheckboxComponent
            name="frontend_hsts"
            checked={fields.frontend_hsts}
            onChange={handleChange}
            label={
              <>
                Enable HSTS
                <small>Browsers will always use HTTPS for this host</small>
              </>
            }
          />
          <div className="rule-form-access">
            <Select
              label="Access profile"
              name="acl"
              value={fields.acl || ""}
              onChange={(e) => onChange({ ...fields, acl: e.target.value || null })}
              disabled={aclLoading}
              options={
                aclLoading
                  ? [{ value: fields.acl || "", label: "Loading profiles…" }]
                  : [
                      { value: "", label: "None, open to everyone" },
                      ...profileOptions,
                    ]
              }
            />
            {onOpenAclManager && (
              <Button variant="secondary" onClick={onOpenAclManager}>
                Manage profiles
              </Button>
            )}
          </div>
          {aclFetchError && (
            <div className="form-error" role="alert">
              Could not load access profiles: {aclFetchError}
            </div>
          )}
        </fieldset>

        <fieldset className="rule-form-group">
          <legend>Backend</legend>
          <p className="form-help">The service on your network that answers</p>
          <div className="rule-form-address">
            <Select
              label="Protocol"
              name="backend_protocol"
              value={fields.backend_protocol}
              onChange={handleChange}
              options={PROTOCOL_OPTIONS}
            />
            <Input
              label="Host"
              name="backend_fqdn"
              value={fields.backend_fqdn}
              onChange={handleChange}
              required
              placeholder="localhost"
              autoCapitalize="none"
              spellCheck="false"
            />
            <Input
              label="Port"
              name="backend_port"
              type="number"
              value={fields.backend_port}
              onChange={handleChange}
              required
              min="1"
              max="65535"
            />
          </div>
        </fieldset>

        <fieldset className="rule-form-group">
          <legend>Custom headers</legend>
          <Button
            variant="quiet"
            size="small"
            className="rule-form-toggle"
            onClick={toggleJsonView}
          >
            {showJsonView ? "Edit as list" : "Edit as JSON"}
          </Button>

          {showJsonView ? (
            <div className="form-group">
              <label htmlFor="custom-headers-json" className="sr-only">
                Custom headers as JSON
              </label>
              <textarea
                id="custom-headers-json"
                value={customHeadersText}
                onChange={handleJsonChange}
                onBlur={handleJsonBlur}
                placeholder='[{"name": "X-Custom-Header", "value": "custom-value"}]'
                rows="8"
                className="form-textarea"
                aria-describedby="json-help"
                spellCheck="false"
              />
              <small id="json-help" className="form-help">
                A list of objects, each with a "name" and a "value".
              </small>
            </div>
          ) : (
            <>
              {(fields.customize_headers || []).map((header, index) => (
                <div key={index} className="header-row">
                  <Input
                    placeholder="Name"
                    aria-label={`Header ${index + 1} name`}
                    value={header.name || ""}
                    onChange={(e) => handleHeaderChange(index, "name", e.target.value)}
                    spellCheck="false"
                  />
                  <Input
                    placeholder="Value"
                    aria-label={`Header ${index + 1} value`}
                    value={header.value || ""}
                    onChange={(e) => handleHeaderChange(index, "value", e.target.value)}
                    spellCheck="false"
                  />
                  <Button
                    variant="icon"
                    className="btn-delete"
                    onClick={() => removeHeader(index)}
                    ariaLabel={`Remove header ${index + 1}`}
                    title="Remove"
                  >
                    <FiTrash2 />
                  </Button>
                </div>
              ))}
              <div className="header-presets">
                <Button variant="secondary" size="small" onClick={addHeader} icon={<FiPlus />}>
                  Add header
                </Button>
                <span className="header-presets-label">Common:</span>
                {HEADER_PRESETS.map((preset) => (
                  <Button
                    key={preset.name}
                    variant="quiet"
                    size="small"
                    onClick={() => addPresetHeader(preset)}
                    ariaLabel={`Add ${preset.name} header`}
                    title={preset.help}
                  >
                    {preset.name}
                  </Button>
                ))}
              </div>
              <details className="header-help">
                <summary>What do these do?</summary>
                <dl>
                  {HEADER_PRESETS.map((preset) => (
                    <React.Fragment key={preset.name}>
                      <dt>{preset.name}</dt>
                      <dd>{preset.help}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              </details>
            </>
          )}
        </fieldset>

        <fieldset className="rule-form-group">
          <legend>Connection</legend>
          <div className="rule-form-timeouts">
            <Input
              label="Connect timeout"
              name="proxy_connect_timeout"
              type="number"
              value={fields.proxy_connect_timeout}
              onChange={handleChange}
              min="1"
              max="3600"
            />
            <Input
              label="Read timeout"
              name="proxy_read_timeout"
              type="number"
              value={fields.proxy_read_timeout}
              onChange={handleChange}
              min="1"
              max="3600"
            />
            <Input
              label="Send timeout"
              name="proxy_send_timeout"
              type="number"
              value={fields.proxy_send_timeout}
              onChange={handleChange}
              min="1"
              max="3600"
            />
            <Select
              label="HTTP version"
              name="proxy_http_version"
              value={fields.proxy_http_version}
              onChange={handleChange}
              options={HTTP_VERSION_OPTIONS}
            />
          </div>
          <p className="form-help">Timeouts are in seconds.</p>
          <CheckboxComponent
            name="proxy_intercept_errors"
            checked={fields.proxy_intercept_errors}
            onChange={handleChange}
            label="Intercept errors"
          />
        </fieldset>
      </div>

      <div className="rule-form-actions">
        <Button type="submit" variant="primary" loading={loading}>
          {editingRule ? "Save changes" : "Create rule"}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
};

RuleForm.propTypes = {
  fields: PropTypes.object.isRequired,
  onChange: PropTypes.func.isRequired,
  onSubmit: PropTypes.func.isRequired,
  onCancel: PropTypes.func.isRequired,
  onOpenAclManager: PropTypes.func,
  aclVersion: PropTypes.number,
  editingRule: PropTypes.object,
  loading: PropTypes.bool,
  error: PropTypes.string,
};

export default RuleForm;

