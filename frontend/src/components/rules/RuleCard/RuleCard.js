import { memo, useLayoutEffect, useRef } from "react";
import { FiEdit2, FiTrash2, FiCopy, FiArrowRight, FiMoreHorizontal, FiPower } from "react-icons/fi";
import Checkbox from "../../common/Checkbox/Checkbox";
import Button from "../../common/Button/Button";
import Menu from "../../common/Menu/Menu";
import RuleAddress from "../RuleAddress/RuleAddress";
import RuleFacts from "../RuleFacts/RuleFacts";
import RuleMeta from "../RuleMeta/RuleMeta";
import { getRuleId } from "../../../utils/ruleFields";
import { keepFocus } from "../../../utils/focus";
import { getRowText, isActive } from "../../../utils/operationText";
import "./RuleCard.css";
import "./RuleCards.css";

/**
 * One rule, as a row of the list or as a card.
 *
 * @param {Object} [props.operationState] - The change of this rule that is most urgent, and as `plan` what the
 *   rule will be once the waiting changes are saved: { enabled, isDeleted, rule }
 * @param {boolean} props.isProfileMissing - The rule names a profile that the NAS no longer has.
 * @param {boolean} props.isEditing - This rule is open in the form.
 * @param {boolean} props.compact - Phone: all actions but Edit go into a menu with words.
 */
const RuleCard = ({
  rule,
  isSelected = false,
  onSelect,
  onEdit,
  onDelete,
  onDuplicate,
  onToggleEnabled,
  loading,
  operationState,
  accessProfileName,
  isProfileMissing,
  isEditing,
  compact,
  view,
}) => {
  const ruleId = getRuleId(rule);
  const name = rule.description || "Unnamed Rule";
  const titleId = `rule-title-${ruleId}`;
  // The server marks a rule that was turned off with enabled: false
  const isOff = rule.enabled === false;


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

  const handleEdit = () => onEdit(ruleId);
  const handleDelete = () => onDelete(ruleId, name);
  const handleDuplicate = () => onDuplicate(ruleId);
  const handleToggleEnabled = () => onToggleEnabled(ruleId, willBeOff, name);

  const isCard = view === "cards";
  const cell = isCard ? undefined : "cell";
  const switchWords = willBeOff ? "Turn on" : "Turn off";
  const switchLabel = `${switchWords} rule`;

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
  const switchButton = (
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
          onChange={() => onSelect(ruleId)}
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
        <RuleFacts rule={rule} accessProfileName={accessProfileName} isProfileMissing={isProfileMissing} />
      ) : (
        <>
          <div role="cell" className="rule-frontend">
            <span className="rule-cell-label">Frontend: </span>
            <RuleAddress side="frontend" rule={rule} />
          </div>

          <div role="cell" className="rule-backend">
            <span className="rule-cell-label">Backend: </span>
            <FiArrowRight className="rule-arrow" aria-hidden="true" />
            <RuleAddress side="backend" rule={rule} />
          </div>

          <div role="cell" className="rule-details">
            <RuleMeta rule={rule} accessProfileName={accessProfileName} isProfileMissing={isProfileMissing} />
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
                { label: switchLabel, icon: <FiPower />, onSelect: handleToggleEnabled },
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

export default memo(RuleCard);
