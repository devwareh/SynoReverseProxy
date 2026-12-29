import React, { memo, useLayoutEffect, useRef } from "react";
import PropTypes from "prop-types";
import { FiEdit2, FiTrash2, FiCopy, FiArrowRight, FiMoreHorizontal, FiPower } from "react-icons/fi";
import Checkbox from "../../common/Checkbox/Checkbox";
import Button from "../../common/Button/Button";
import Menu from "../../common/Menu/Menu";
import RuleAddress from "../RuleAddress/RuleAddress";
import RuleFacts from "../RuleFacts/RuleFacts";
import RuleMeta from "../RuleMeta/RuleMeta";
import { getAclWhenOn, getRuleId, getRuleUrl } from "../../../utils/ruleFields";
import { keepFocus } from "../../../utils/focus";
import { getRowText, isActive } from "../../../utils/operationText";
import "./RuleCard.css";
import "./RuleCards.css";

const RuleCard = ({
  rule,
  isSelected = false,
  onSelect,
  onEdit,
  onDelete,
  onDuplicate,
  onToggleEnabled,
  loading = false,
  operationState = null,
  accessProfileName = null,
  isProfileMissing = false,
  isEditing = false,
  compact = false,
  view = "list",
}) => {
  const ruleId = getRuleId(rule);
  const name = rule.description || "Unnamed Rule";
  const titleId = `rule-title-${ruleId}`;
  // The server marks a rule that was turned off with enabled: false
  const isOff = rule.enabled === false;
  const frontendProtocol = rule.frontend?.protocol === 1 ? "HTTPS" : "HTTP";
  const backendProtocol = rule.backend?.protocol === 1 ? "HTTPS" : "HTTP";
  const frontendPort = rule.frontend?.port || 443;
  const backendPort = rule.backend?.port || 5000;
  const frontendFqdn = rule.frontend?.fqdn;
  const frontendHref = getRuleUrl(rule);

  const status = operationState?.status;
  const plan = operationState?.plan;
  // The rule can be changed again while it is being saved. Only what is about to go can't.
  const unavailable = loading || status === "opening" || Boolean(plan?.isDeleted);
  // Another press turns around what is planned, not what the NAS has now
  const willBeOff = plan?.enabled === undefined ? isOff : !plan.enabled;

  // A deleted rule takes the focused button with it. Go on with the rule beside it.
  const rowRef = useRef(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    return () => {
      if (!row?.contains(document.activeElement)) return;
      const neighbours = [row.nextElementSibling, row.previousElementSibling];
      setTimeout(() => {
        if (document.activeElement !== document.body) return;
        const next = neighbours.find((element) => element?.isConnected)?.querySelector(".rule-title");
        if (next) next.focus();
        else keepFocus();
      });
    };
  }, []);

  const handleSelect = () => {
    onSelect(ruleId);
  };

  const handleEdit = () => {
    onEdit(ruleId);
  };

  const handleDelete = () => {
    onDelete(ruleId, name);
  };

  const handleDuplicate = () => {
    onDuplicate(ruleId);
  };

  const handleToggleEnabled = () => {
    onToggleEnabled(ruleId, willBeOff, name);
  };

  const isCard = view === "cards";
  const cell = isCard ? undefined : "cell";
  const switchLabel = willBeOff ? "Turn on rule" : "Turn off rule";

  // A card has room for words on the two actions that are used most
  const wordButton = isCard ? { variant: "quiet", size: "small" } : { variant: "icon" };
  const editButton = (
    <Button
      {...wordButton}
      id={`edit-rule-${ruleId}`}
      onClick={handleEdit}
      ariaLabel="Edit rule"
      aria-describedby={titleId}
      title={isCard ? undefined : "Edit"}
      icon={isCard ? <FiEdit2 /> : undefined}
      unavailable={unavailable}
    >
      {isCard ? "Edit" : <FiEdit2 />}
    </Button>
  );
  const switchWords = willBeOff ? "Turn on" : "Turn off";
  const switchButton = onToggleEnabled && (
    <Button
      {...wordButton}
      onClick={handleToggleEnabled}
      ariaLabel={switchLabel}
      aria-describedby={titleId}
      title={isCard ? undefined : switchWords}
      icon={isCard ? <FiPower /> : undefined}
      unavailable={unavailable}
    >
      {isCard ? switchWords : <FiPower />}
    </Button>
  );
  const duplicateButton = (
    <Button
      variant="icon"
      className="btn-duplicate"
      onClick={handleDuplicate}
      ariaLabel="Duplicate rule"
      aria-describedby={titleId}
      title="Duplicate"
      unavailable={unavailable}
    >
      <FiCopy />
    </Button>
  );
  const deleteButton = (
    <Button
      variant="icon"
      className="btn-delete"
      onClick={handleDelete}
      ariaLabel="Delete rule"
      aria-describedby={titleId}
      title="Delete"
      unavailable={unavailable}
    >
      <FiTrash2 />
    </Button>
  );

  return (
    <div
      ref={rowRef}
      role={isCard ? "listitem" : "row"}
      aria-labelledby={titleId}
      aria-current={isEditing || undefined}
      className={["rule", isSelected && "rule-selected", isOff && "rule-off", isEditing && "rule-editing"]
        .filter(Boolean)
        .join(" ")}
    >
      <div role={cell} className="rule-select">
        <Checkbox
          checked={isSelected}
          onChange={handleSelect}
          disabled={unavailable}
          aria-label={`Select rule: ${name}`}
        />
      </div>

      <div {...(isCard ? { role: "heading", "aria-level": 3 } : { role: "rowheader" })} className="rule-name">
        {/* The name is the first thing people tap */}
        <button
          type="button"
          id={titleId}
          className="rule-title"
          onClick={unavailable ? undefined : handleEdit}
          aria-disabled={unavailable || undefined}
        >
          {name}
        </button>
        {isOff && (
          <span className="rule-off-label" title="Visitors are refused until you turn it back on">
            Off
          </span>
        )}
        {status && (
          <span className={`rule-status rule-status-${status}`}>
            {isActive(status) && <span className="spinner" aria-hidden="true" />}
            {getRowText(operationState.kind, status)}
          </span>
        )}
      </div>

      {isCard ? (
        <RuleFacts
          rule={rule}
          hasProfile={Boolean(getAclWhenOn(rule))}
          accessProfileName={accessProfileName}
          isProfileMissing={isProfileMissing}
        />
      ) : (
        <>
          <div role="cell" className="rule-frontend">
            <span className="rule-cell-label">Frontend: </span>
            <RuleAddress
              side="frontend"
              protocol={frontendProtocol}
              fqdn={frontendFqdn}
              port={frontendPort}
              href={frontendHref}
            />
          </div>

          <div role="cell" className="rule-backend">
            <span className="rule-cell-label">Backend: </span>
            <FiArrowRight className="rule-arrow" aria-hidden="true" />
            <RuleAddress side="backend" protocol={backendProtocol} fqdn={rule.backend?.fqdn} port={backendPort} />
          </div>

          <div role="cell" className="rule-details">
            <RuleMeta
              hsts={Boolean(rule.frontend?.https?.hsts)}
              unencrypted={frontendProtocol === "HTTP" && !isOff}
              accessProfile={getAclWhenOn(rule) && !isProfileMissing ? accessProfileName || "Access profile" : null}
              profileMissing={isProfileMissing && !isOff}
              customHeadersCount={rule.customize_headers?.length || 0}
              connectTimeout={rule.proxy_connect_timeout || 60}
              readTimeout={rule.proxy_read_timeout || 60}
              sendTimeout={rule.proxy_send_timeout || 60}
            />
          </div>
        </>
      )}

      {/* The buttons share their names across rows, so each is described by its rule. */}
      <div role={cell} className="rule-actions">
        {isCard ? (
          <>
            {editButton}
            {switchButton}
            {duplicateButton}
            {deleteButton}
          </>
        ) : compact ? (
          <>
            {editButton}
            <Menu
              variant="icon"
              icon={<FiMoreHorizontal />}
              ariaLabel="More actions"
              buttonProps={{ "aria-describedby": titleId, unavailable }}
              items={[
                ...(onToggleEnabled ? [{ label: switchLabel, icon: <FiPower />, onSelect: handleToggleEnabled }] : []),
                { label: "Duplicate rule", icon: <FiCopy />, onSelect: handleDuplicate },
                { label: "Delete rule", icon: <FiTrash2 />, onSelect: handleDelete, danger: true },
              ]}
            />
          </>
        ) : (
          <>
            {switchButton}
            {duplicateButton}
            {editButton}
            {deleteButton}
          </>
        )}
      </div>
    </div>
  );
};

RuleCard.propTypes = {
  rule: PropTypes.shape({
    UUID: PropTypes.string,
    uuid: PropTypes.string,
    id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    description: PropTypes.string,
    enabled: PropTypes.bool,
    frontend: PropTypes.shape({
      protocol: PropTypes.number,
      port: PropTypes.number,
      fqdn: PropTypes.string,
      acl: PropTypes.string,
      https: PropTypes.shape({
        hsts: PropTypes.bool,
      }),
    }),
    backend: PropTypes.shape({
      protocol: PropTypes.number,
      port: PropTypes.number,
      fqdn: PropTypes.string,
    }),
    proxy_connect_timeout: PropTypes.number,
    proxy_read_timeout: PropTypes.number,
    proxy_send_timeout: PropTypes.number,
    customize_headers: PropTypes.array,
  }).isRequired,
  isSelected: PropTypes.bool,
  onSelect: PropTypes.func.isRequired,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
  onDuplicate: PropTypes.func.isRequired,
  onToggleEnabled: PropTypes.func,
  loading: PropTypes.bool,
  operationState: PropTypes.shape({
    status: PropTypes.string,
    operationId: PropTypes.string,
    kind: PropTypes.string,
    /** What the rule will be once the waiting changes are saved */
    plan: PropTypes.shape({ enabled: PropTypes.bool, isDeleted: PropTypes.bool, rule: PropTypes.object }),
  }),
  accessProfileName: PropTypes.string,
  /** The rule names a profile that the NAS no longer has */
  isProfileMissing: PropTypes.bool,
  /** This rule is open in the form */
  isEditing: PropTypes.bool,
  /** Phone: all actions but Edit go into a menu with words */
  compact: PropTypes.bool,
  view: PropTypes.oneOf(["list", "cards"]),
};

export default memo(RuleCard);
