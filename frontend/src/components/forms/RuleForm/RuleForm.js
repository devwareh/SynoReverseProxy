import React, { useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { FiPlus, FiTrash2 } from "react-icons/fi";
import { Input, Select, Checkbox as CheckboxComponent, Button } from "../../common";
import {
  DEFAULT_RULE_FIELDS,
  HEADER_PRESETS,
  HTTP_VERSION_OPTIONS,
  PROTOCOL_OPTIONS,
} from "../../../utils/constants";
import { aclAPI } from "../../../utils/api";
import { isOffProfile } from "../../../utils/accessProfiles";
import { toErrorString } from "../../../utils/errors";
import { getUsualPort, isHeaderList, parseAddress } from "../../../utils/ruleFields";
import "./RuleForm.css";

const CONNECTION_FIELDS = [
  "proxy_connect_timeout",
  "proxy_read_timeout",
  "proxy_send_timeout",
  "proxy_http_version",
  "proxy_intercept_errors",
];

const toText = (headers) => JSON.stringify(headers || [], null, 2);

/** What is wrong with the header text, or null. */
const findHeaderProblem = (text) => {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "This isn't valid JSON, so the headers can't be saved yet.";
  }
  return isHeaderList(parsed)
    ? null
    : 'This has to be a list of objects, each with a "name" and a "value".';
};

/** Settings most rules leave alone: closed, with one line on what they are now. */
const Section = ({ title, summary, startOpen, children }) => {
  const [open, setOpen] = useState(startOpen);
  return (
    <details
      className="rule-form-section"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      // The browser can't point at a field that is folded away
      onInvalidCapture={() => setOpen(true)}
    >
      <summary>
        <span className="rule-form-section-title">{title}</span>
        {!open && <span className="rule-form-section-summary">{summary}</span>}
      </summary>
      <div className="rule-form-group">{children}</div>
    </details>
  );
};

Section.propTypes = {
  title: PropTypes.string.isRequired,
  summary: PropTypes.string.isRequired,
  startOpen: PropTypes.bool.isRequired,
  children: PropTypes.node.isRequired,
};

const NO_ERRORS = { fields: {}, messages: [] };

const RuleForm = ({
  fields,
  onChange,
  onSubmit,
  onCancel,
  onOpenAclManager,
  onHeadersInvalid,
  aclVersion = 0,
  editingRule = null,
  copyOf = null,
  loading = false,
  errors = NO_ERRORS,
}) => {
  const formRef = useRef(null);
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
          setAclFetchError(toErrorString(err, "Failed to load access profiles"));
        }
      })
      .finally(() => { if (!cancelled) setAclLoading(false); });
    return () => { cancelled = true; };
  }, [aclVersion]);
  const headers = fields.customize_headers || [];
  const [headersText, setHeadersText] = useState(() => toText(headers));
  const [headersError, setHeadersError] = useState(null);

  // The rule's own profile stays in the list even when the list couldn't be loaded.
  // Otherwise the form would show "None" for a restricted rule.
  const profileOptions = aclProfiles.filter((p) => !isOffProfile(p)).map((p) => ({ value: p.UUID, label: p.name }));
  if (fields.acl && !profileOptions.some((option) => option.value === fields.acl)) {
    profileOptions.push({ value: fields.acl, label: aclLoading || aclFetchError ? "Current profile (name not available)" : "Deleted profile (please choose another)" });
  }

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    onChange({ ...fields, [name]: type === "checkbox" ? checked : value });
  };

  // 443 goes with HTTPS and 80 with HTTP, unless the user chose another port
  const handleFrontendProtocol = (e) => {
    const protocol = Number(e.target.value);
    const hadUsualPort = Number(fields.frontend_port) === getUsualPort(fields.frontend_protocol);
    onChange({
      ...fields,
      frontend_protocol: protocol,
      frontend_port: hadUsualPort ? getUsualPort(protocol) : fields.frontend_port,
      frontend_hsts: protocol === 1 && fields.frontend_hsts,
    });
  };

  // A pasted address fills all three fields
  const handleHost = (end) => (e) => {
    const address = parseAddress(e.target.value);
    if (!address) {
      handleChange(e);
      return;
    }
    onChange({
      ...fields,
      [`${end}_protocol`]: address.protocol,
      [`${end}_fqdn`]: address.fqdn,
      [`${end}_port`]: address.port,
      ...(end === "frontend" && address.protocol === 0 ? { frontend_hsts: false } : {}),
    });
  };

  const setHeaders = (newHeaders) => onChange({ ...fields, customize_headers: newHeaders });

  const handleHeaderChange = (index, field, value) =>
    setHeaders(headers.map((header, i) => (i === index ? { ...header, [field]: value } : header)));

  const hasHeader = (name) => headers.some((header) => String(header.name ?? "").toLowerCase() === name.toLowerCase());

  const addPreset = (preset) => setHeaders([...headers, ...preset.headers.filter(({ name }) => !hasHeader(name))]);

  const showHeadersError = (problem) => {
    setHeadersError(problem);
    document.getElementById("custom-headers-json")?.focus();
  };

  const toggleJsonView = () => {
    if (showJsonView) {
      const problem = findHeaderProblem(headersText);
      if (problem) {
        showHeadersError(problem);
        return;
      }
    } else {
      setHeadersText(toText(headers));
    }
    setHeadersError(null);
    setShowJsonView(!showJsonView);
  };

  const handleJsonChange = (e) => {
    const text = e.target.value;
    setHeadersText(text);
    const problem = findHeaderProblem(text);
    onHeadersInvalid?.(Boolean(problem));
    if (problem) return; // still typing; it is judged when the user leaves the field
    setHeadersError(null);
    setHeaders(JSON.parse(text));
  };

  const undoHeadersText = () => {
    setHeadersText(toText(headers));
    setHeadersError(null);
    onHeadersInvalid?.(false);
  };

  const handleSubmit = (e) => {
    const problem = showJsonView ? findHeaderProblem(headersText) : null;
    if (problem) {
      e.preventDefault();
      showHeadersError(problem);
      return;
    }
    onSubmit(e);
  };

  // Go to the first field the check complained about, or to the message on top
  useEffect(() => {
    if (Object.keys(errors.fields).length > 0) formRef.current?.querySelector('[aria-invalid="true"]')?.focus();
    else if (errors.messages.length > 0) formRef.current?.querySelector(".form-message")?.scrollIntoView?.({ block: "center" });
  }, [errors]);

  // A copy needs an address of its own before anything else
  const isCopy = Boolean(copyOf);
  useEffect(() => {
    if (!isCopy) return;
    const host = document.getElementById("frontend_fqdn");
    host?.focus();
    host?.select();
  }, [isCopy]);

  // Give focus back to the row that opened the form, or to the button for a new rule.
  const editingId = editingRule?.id;
  useEffect(
    () => () => document.getElementById(editingId ? `edit-rule-${editingId}` : "new-rule")?.focus(),
    [editingId]
  );

  const title = editingRule ? `Edit ${editingRule.name || "rule"}` : copyOf ? `Copy of ${copyOf}` : "New rule";
  const hasOwnConnection = CONNECTION_FIELDS.some((name) => String(fields[name]) !== String(DEFAULT_RULE_FIELDS[name]));
  const canUseHsts = Number(fields.frontend_protocol) === 1;

  return (
    <form className="rule-form" ref={formRef} onSubmit={handleSubmit} aria-labelledby="rule-form-title">
      <div className="rule-form-fields">
        <h2 id="rule-form-title">{title}</h2>

        {errors.messages.length > 0 && (
          <div className="form-message" role="alert">
            {errors.messages.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        )}

        {editingRule?.isOff && <p className="form-help">This rule is off. Saving keeps it off.</p>}

        <Input
          label="Name"
          name="description"
          value={fields.description}
          onChange={handleChange}
          required
          autoFocus={!isCopy}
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
              onChange={handleFrontendProtocol}
              options={PROTOCOL_OPTIONS}
            />
            <Input
              label="Host"
              name="frontend_fqdn"
              value={fields.frontend_fqdn}
              onChange={handleHost("frontend")}
              error={errors.fields.frontend_fqdn}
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
              error={errors.fields.frontend_port}
              required
              min="1"
              max="65535"
            />
          </div>
          <CheckboxComponent
            name="frontend_hsts"
            checked={fields.frontend_hsts}
            onChange={handleChange}
            disabled={!canUseHsts}
            label={
              <>
                Enable HSTS
                <small>
                  {canUseHsts
                    ? "Browsers always use HTTPS for this host. They remember it, also after you turn it off."
                    : "Needs HTTPS"}
                </small>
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
              onChange={handleHost("backend")}
              error={errors.fields.backend_fqdn}
              required
              placeholder="localhost"
              autoCapitalize="none"
              spellCheck="false"
            />
            <Input
              label="Port"
              name="backend_port"
              type="number"
              placeholder="8080"
              value={fields.backend_port}
              onChange={handleChange}
              error={errors.fields.backend_port}
              required
              min="1"
              max="65535"
            />
          </div>
        </fieldset>

        <Section
          title="Custom headers"
          summary={headers.length === 0 ? "None" : headers.map((header) => header.name).join(", ")}
          startOpen={headers.length > 0}
        >
          {showJsonView ? (
            <div className="form-group">
              <label htmlFor="custom-headers-json" className="form-label">
                Custom headers as JSON
              </label>
              <textarea
                id="custom-headers-json"
                value={headersText}
                onChange={handleJsonChange}
                onBlur={() => setHeadersError(findHeaderProblem(headersText))}
                placeholder='[{"name": "X-Custom-Header", "value": "custom-value"}]'
                rows="8"
                className={headersError ? "form-textarea form-input-error" : "form-textarea"}
                aria-invalid={headersError ? "true" : "false"}
                aria-describedby={headersError ? "json-error" : "json-help"}
                autoCapitalize="none"
                spellCheck="false"
              />
              {headersError ? (
                <div id="json-error" className="form-error" role="alert">
                  {headersError}{" "}
                  <button type="button" className="link-button" onClick={undoHeadersText}>
                    Undo my changes
                  </button>
                </div>
              ) : (
                <small id="json-help" className="form-help">
                  A list of objects, each with a "name" and a "value".
                </small>
              )}
            </div>
          ) : (
            headers.map((header, index) => (
              <div key={index} className="header-row">
                <Input
                  className="header-name"
                  placeholder="Name"
                  aria-label={`Header ${index + 1} name`}
                  value={header.name || ""}
                  onChange={(e) => handleHeaderChange(index, "name", e.target.value)}
                  autoCapitalize="none"
                  spellCheck="false"
                />
                <Input
                  className="header-value"
                  placeholder="Value"
                  aria-label={`Header ${index + 1} value`}
                  value={header.value || ""}
                  onChange={(e) => handleHeaderChange(index, "value", e.target.value)}
                  autoCapitalize="none"
                  spellCheck="false"
                />
                <Button
                  variant="icon"
                  className="btn-delete"
                  onClick={() => setHeaders(headers.filter((_, i) => i !== index))}
                  ariaLabel={`Remove header ${index + 1}`}
                  title="Remove"
                >
                  <FiTrash2 />
                </Button>
              </div>
            ))
          )}
          <div className="header-presets">
            {!showJsonView && (
              <>
                <Button
                  variant="secondary"
                  size="small"
                  onClick={() => setHeaders([...headers, { name: "", value: "" }])}
                  icon={<FiPlus />}
                >
                  Add header
                </Button>
                {HEADER_PRESETS.map((preset) => (
                  <Button
                    key={preset.name}
                    variant="quiet"
                    size="small"
                    onClick={() => addPreset(preset)}
                    disabled={preset.headers.every(({ name }) => hasHeader(name))}
                    ariaLabel={`Add ${preset.name} header`}
                    title={preset.help}
                  >
                    {preset.name}
                  </Button>
                ))}
              </>
            )}
            <Button variant="quiet" size="small" onClick={toggleJsonView}>
              {showJsonView ? "Edit as list" : "Edit as JSON"}
            </Button>
          </div>
          {!showJsonView && (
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
          )}
        </Section>

        <Section
          title="Connection"
          summary={hasOwnConnection ? "Changed" : "Standard: 60 second timeouts, HTTP 1.1"}
          startOpen={hasOwnConnection}
        >
          <div className="rule-form-timeouts">
            {[
              ["proxy_connect_timeout", "Connect timeout"],
              ["proxy_read_timeout", "Read timeout"],
              ["proxy_send_timeout", "Send timeout"],
            ].map(([name, label]) => (
              <Input
                key={name}
                label={label}
                name={name}
                type="number"
                value={fields[name]}
                onChange={handleChange}
                placeholder="60"
                min="1"
                max="3600"
              />
            ))}
            <Select
              label="HTTP version"
              name="proxy_http_version"
              value={fields.proxy_http_version}
              onChange={handleChange}
              options={HTTP_VERSION_OPTIONS}
            />
          </div>
          <p className="form-help">
            Timeouts are in seconds. Raise the read timeout if long uploads or slow pages break off.
          </p>
          <CheckboxComponent
            name="proxy_intercept_errors"
            checked={fields.proxy_intercept_errors}
            onChange={handleChange}
            label={
              <>
                Intercept errors
                <small>Visitors see an error page of the NAS in place of the one from the service</small>
              </>
            }
          />
        </Section>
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
  /** Called with true while the header text can't be read, and with false afterwards */
  onHeadersInvalid: PropTypes.func,
  aclVersion: PropTypes.number,
  editingRule: PropTypes.shape({ id: PropTypes.string, name: PropTypes.string, isOff: PropTypes.bool }),
  /** The name of the rule that this new one started from */
  copyOf: PropTypes.string,
  loading: PropTypes.bool,
  errors: PropTypes.shape({
    fields: PropTypes.objectOf(PropTypes.string).isRequired,
    messages: PropTypes.arrayOf(PropTypes.string).isRequired,
  }),
};

export default RuleForm;

