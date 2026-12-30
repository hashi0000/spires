import React, { useMemo, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../utils/firebase';
import { Plus, Edit3, Trash2, Users, Eye, EyeOff } from 'lucide-react';
import { Driver, Vehicle } from '../types/types';
import { vehicleOptionLabel } from '../utils/allocation';
import { applyDriverComplianceUpdate } from '../utils/driverFirestoreWrite';
import { getExpiryStatus, getDbsExpiryStatus, expiryStatusLabel, dbsExpiryStatusLabel } from '../utils/driverExpiry';

interface DriversProps {
  drivers: Driver[];
  vehicles?: Vehicle[];
  onAddDriver: () => void;
  onEditDriver: (driver: Driver) => void;
  onDeleteDriver: (id: string, name: string) => void;
}

function sortDrivers(drivers: Driver[]): Driver[] {
  return [...drivers].sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

function formatExpiry(value?: string): string {
  if (!value) return 'Not set';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return 'Not set';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatDbsExpiry(driver: Driver): string {
  if (driver.compliance?.dbsUpdateService) {
    return driver.compliance?.dbsExpiry
      ? formatExpiry(driver.compliance.dbsExpiry)
      : 'Update Service';
  }
  return formatExpiry(driver.compliance?.dbsExpiry);
}

function expiryTagClass(status: ReturnType<typeof getExpiryStatus>): string {
  switch (status) {
    case 'valid':
      return 'expiry-tag expiry-tag--valid';
    case 'warning':
      return 'expiry-tag expiry-tag--warning';
    case 'expired':
      return 'expiry-tag expiry-tag--expired';
    default:
      return 'expiry-tag expiry-tag--missing';
  }
}

function DocLink({ url }: { url?: string }) {
  if (url && url.length > 0) {
    return (
      <button
        type="button"
        className="doc-link"
        onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
      >
        View
      </button>
    );
  }
  return <span className="doc-link--missing">Missing</span>;
}

const Drivers: React.FC<DriversProps> = ({
  drivers,
  vehicles = [],
  onAddDriver,
  onEditDriver,
  onDeleteDriver,
}) => {
  const [hideInactive, setHideInactive] = useState(true);
  const [accessBusy, setAccessBusy] = useState<string | null>(null);
  const [accessError, setAccessError] = useState('');
  const [vehicleMessage, setVehicleMessage] = useState('');
  const [pendingAccess, setPendingAccess] = useState<{ driver: Driver; action: 'reset' | 'revoke' } | null>(null);
  const [issuedAccess, setIssuedAccess] = useState<{ driverName: string; code: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const generationLock = useRef(false);
  const saveDriverVehicles = async (driver: Driver, field: 'defaultVehicleId' | 'secondaryVehicleId', value: string) => {
    if (!driver.id) return;
    const defaultVehicleId = field === 'defaultVehicleId' ? value : (driver.defaultVehicleId || '');
    let secondaryVehicleId = field === 'secondaryVehicleId' ? value : (driver.secondaryVehicleId || '');
    if (!secondaryVehicleId || secondaryVehicleId === defaultVehicleId) secondaryVehicleId = '';
    setVehicleMessage('');
    try {
      await applyDriverComplianceUpdate(driver.id, { defaultVehicleId, secondaryVehicleId });
      setVehicleMessage(`${driver.name}: vehicles saved.`);
    } catch (error) {
      setVehicleMessage(error instanceof Error ? error.message : 'The vehicles were not saved.');
    }
  };
  const closeIssuedAccess = () => {
    setIssuedAccess(null);
    setCopied(false);
  };

  const requestAccess = (driver: Driver, action: 'reset' | 'revoke') => {
    if (!driver.id || accessBusy || generationLock.current) return;
    setAccessError('');
    setPendingAccess({ driver, action });
  };

  const confirmAccess = async () => {
    if (!pendingAccess?.driver.id || accessBusy || generationLock.current) return;
    const driver = pendingAccess.driver;
    const driverId = driver.id;
    if (!driverId) return;
    const action = pendingAccess.action;
    generationLock.current = true;
    setAccessBusy(driverId);
    setAccessError('');
    try {
      const result = await httpsCallable(functions, 'manageDriverAccess')({ driverId, action });
      const data = result.data as { code?: string | null; message: string };
      setPendingAccess(null);
      if (action === 'reset' && data.code && /^\d{6}$/.test(data.code)) {
        setIssuedAccess({ driverName: driver.name, code: data.code });
      } else if (action === 'reset') {
        setAccessError('The office did not receive a new six-digit code. Generate again if needed.');
      } else {
        setVehicleMessage(`${driver.name}: access and previous sessions revoked.`);
      }
    } catch (error) {
      setAccessError(error instanceof Error ? error.message : 'Could not change access.');
    } finally {
      generationLock.current = false;
      setAccessBusy(null);
    }
  };

  const copyIssuedCode = async () => {
    if (!issuedAccess) return;
    try {
      await navigator.clipboard.writeText(issuedAccess.code);
      setCopied(true);
    } catch {
      setAccessError('The code could not be copied. Write it down from this screen.');
    }
  };

  const inactiveCount = useMemo(() => drivers.filter((d) => !d.active).length, [drivers]);
  const activeCount = drivers.length - inactiveCount;

  const displayedDrivers = useMemo(() => {
    const sorted = sortDrivers(drivers);
    return hideInactive ? sorted.filter((d) => d.active) : sorted;
  }, [drivers, hideInactive]);

  return (
    <div className="space-y-6">
      {accessError ? <p role="alert" className="p-4 bg-white border rounded">{accessError}</p> : null}
      {vehicleMessage ? <p role="status" className="text-sm">{vehicleMessage}</p> : null}
      {pendingAccess ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="driver-access-confirm-title">
          <div className="modal-content">
            <div className="modal-header">
              <h2 id="driver-access-confirm-title" className="modal-title">
                {pendingAccess.action === 'reset' ? 'Generate a new access code' : 'Revoke driver access'}
              </h2>
            </div>
            <div className="modal-body">
              <p><strong>{pendingAccess.driver.name}</strong></p>
              {pendingAccess.action === 'reset' ? (
                <>
                  <p>This creates a single-use six-digit code. The driver must activate it within 24 hours.</p>
                  <p>Generating a new code revokes previous sessions on every device.</p>
                </>
              ) : (
                <p>This revokes access and previous sessions on every device.</p>
              )}
              {accessBusy ? <p role="status">Working…</p> : null}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" disabled={Boolean(accessBusy)} onClick={() => setPendingAccess(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" disabled={Boolean(accessBusy)} onClick={() => void confirmAccess()}>
                {accessBusy ? 'Working…' : pendingAccess.action === 'reset' ? 'Generate code' : 'Revoke access'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {issuedAccess ? (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="driver-access-issued-title">
          <div className="modal-content">
            <div className="modal-header">
              <h2 id="driver-access-issued-title" className="modal-title">New access code</h2>
            </div>
            <div className="modal-body">
              <p><strong>{issuedAccess.driverName}</strong></p>
              <p className="driver-access-code" aria-live="polite">{issuedAccess.code}</p>
              <p>This code is single-use and expires in 24 hours. After the driver signs in, the phone stays signed in.</p>
              <p>Previous sessions are revoked. This code is shown once and is not stored in plain text.</p>
              {copied ? <p role="status">Code copied.</p> : null}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-primary" onClick={() => void copyIssuedCode()}>Copy code</button>
              <a
                className="btn"
                href={`https://wa.me/?text=${encodeURIComponent(`Spires Taxis access code for ${issuedAccess.driverName}: ${issuedAccess.code}. Single use, expires in 24 hours.`)}`}
                target="_blank"
                rel="noreferrer"
              >
                WhatsApp
              </a>
              <button type="button" className="btn" onClick={closeIssuedAccess}>Done</button>
            </div>
          </div>
        </div>
      ) : null}
      <div className="flex justify-between items-center flex-wrap gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Drivers <span className="fleet-count">{drivers.length}</span></h2>
          {drivers.length > 0 && (
            <p className="text-sm text-gray-500 mt-1">
              {activeCount} active
              {inactiveCount > 0 && ` · ${inactiveCount} inactive`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {inactiveCount > 0 && (
            <button
              type="button"
              onClick={() => setHideInactive((prev) => !prev)}
              className="btn btn-secondary"
            >
              {hideInactive ? <Eye className="h-4 w-4 mr-2" /> : <EyeOff className="h-4 w-4 mr-2" />}
              {hideInactive ? `Show ${inactiveCount} inactive` : 'Hide inactive'}
            </button>
          )}
          <button onClick={onAddDriver} className="btn btn-primary">
            <Plus className="h-4 w-4 mr-2" />
            Add Driver
          </button>
        </div>
      </div>

      {drivers.length === 0 ? (
        <div className="card text-center">
          <Users className="h-12 w-12 text-gray-500 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-gray-900 mb-2">No drivers added yet</h3>
          <button onClick={onAddDriver} className="btn btn-primary mt-2">
            <Plus className="h-4 w-4 mr-2" />
            Add Your First Driver
          </button>
        </div>
      ) : displayedDrivers.length === 0 ? (
        <div className="card text-center">
          <p className="text-gray-700 font-medium">No active drivers</p>
          <button
            type="button"
            onClick={() => setHideInactive(false)}
            className="btn btn-secondary mt-3"
          >
            Show inactive drivers
          </button>
        </div>
      ) : (
        <ul className="driver-list">
          {displayedDrivers.map((driver) => (
            <li key={driver.id}>
              <article className={`driver-card${driver.active ? '' : ' driver-card--inactive'}`}>
                <div className="driver-card-main">
                  <div
                    className={`driver-identity${driver.active ? '' : ' driver-identity--inactive'}`}
                  >
                    <span className="driver-identity__label">Driver</span>
                    <span className="driver-identity__name">{driver.name}</span>
                    <div className="driver-identity__badges">
                      <span
                        className={`driver-identity__status ${
                          driver.active
                            ? 'driver-identity__status--active'
                            : 'driver-identity__status--inactive'
                        }`}
                      >
                        {driver.active ? 'Active' : 'Inactive'}
                      </span>
                      {driver.isSchoolApproved === true && (
                        <span className="driver-identity__school">School approved</span>
                      )}
                    </div>
                  </div>

                  <div className="driver-card-body">
                    <div className="driver-card-top">
                      <div className="driver-details-grid">
                        <div>
                          <p className="driver-field__label">Phone</p>
                          <p className="driver-field__value">{driver.phoneNumber || '—'}</p>
                        </div>
                        <div>
                          <p className="driver-field__label">Email</p>
                          <p className="driver-field__value driver-field__value--muted">
                            {driver.email || '—'}
                          </p>
                        </div>
                        <div className="driver-vehicle-edit" style={{ gridColumn: '1 / -1' }}>
                          <label>Usual vehicle
                            <select className="form-input" aria-label={`Usual vehicle for ${driver.name}`} value={driver.defaultVehicleId || ''} onChange={(event) => void saveDriverVehicles(driver, 'defaultVehicleId', event.target.value)}>
                              <option value="">Not set</option>
                              {vehicles.filter((vehicle) => vehicle.id).map((vehicle) => (
                                <option key={vehicle.id} value={vehicle.id}>{vehicleOptionLabel(vehicle)}</option>
                              ))}
                            </select>
                          </label>
                          <label>Second vehicle
                            <select className="form-input" aria-label={`Second vehicle for ${driver.name}`} value={driver.secondaryVehicleId && driver.secondaryVehicleId !== driver.defaultVehicleId ? driver.secondaryVehicleId : ''} onChange={(event) => void saveDriverVehicles(driver, 'secondaryVehicleId', event.target.value)}>
                              <option value="">No second vehicle</option>
                              {vehicles.filter((vehicle) => vehicle.id && vehicle.id !== driver.defaultVehicleId).map((vehicle) => (
                                <option key={vehicle.id} value={vehicle.id}>{vehicleOptionLabel(vehicle)}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div>
                          <p className="driver-field__label">Licence no.</p>
                          <p className="driver-field__value">
                            {driver.licenseNumber?.trim() || '—'}
                          </p>
                        </div>
                        <div>
                          <p className="driver-field__label">Licence expiry</p>
                          <p className="driver-field__value">{formatExpiry(driver.licenseExpiry)}</p>
                          {driver.licenseExpiry ? (
                            <span className={expiryTagClass(getExpiryStatus(driver.licenseExpiry))}>
                              {expiryStatusLabel(getExpiryStatus(driver.licenseExpiry))}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="driver-card-actions">
                        <button type="button" className="btn btn-sm" disabled={Boolean(accessBusy) || !driver.active} onClick={() => requestAccess(driver, 'reset')}>New access code</button>
                        <button type="button" className="btn btn-sm" disabled={Boolean(accessBusy)} onClick={() => requestAccess(driver, 'revoke')}>Revoke access</button>
                        <button
                          type="button"
                          onClick={() => onEditDriver(driver)}
                          className="btn btn-primary btn-sm"
                        >
                          <Edit3 className="h-4 w-4 mr-2" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDriver(driver.id!, driver.name)}
                          className="btn btn-danger btn-sm"
                        >
                          <Trash2 className="h-4 w-4 mr-2" />
                          Delete
                        </button>
                      </div>
                    </div>

                    {driver.address?.trim() ? (
                      <p className="driver-notes">
                        <strong>Address:</strong> {driver.address.trim()}
                      </p>
                    ) : null}
                    {driver.notes?.trim() ? (
                      <p className="driver-notes">{driver.notes.trim()}</p>
                    ) : null}
                  </div>
                </div>

                <div className="driver-compliance">
                  <p className="driver-compliance__title">Compliance</p>
                  <div className="driver-compliance-grid">
                    <div className="driver-compliance-item">
                      <p className="driver-compliance-item__label">Badge</p>
                      {driver.licensing?.badgeNumber?.trim() ? (
                        <p className="driver-compliance-item__date">{driver.licensing.badgeNumber.trim()}</p>
                      ) : null}
                      <p className="driver-compliance-item__date">
                        {formatExpiry(driver.licensing?.badgeExpiry)}
                      </p>
                      <span className={expiryTagClass(getExpiryStatus(driver.licensing?.badgeExpiry))}>
                        {expiryStatusLabel(getExpiryStatus(driver.licensing?.badgeExpiry))}
                      </span>
                    </div>
                    <div className="driver-compliance-item">
                      <p className="driver-compliance-item__label">DBS</p>
                      <p className="driver-compliance-item__date">
                        {formatDbsExpiry(driver)}
                      </p>
                      <span
                        className={expiryTagClass(
                          getDbsExpiryStatus(driver.compliance?.dbsExpiry, driver.compliance?.dbsUpdateService)
                        )}
                      >
                        {dbsExpiryStatusLabel(
                          getDbsExpiryStatus(driver.compliance?.dbsExpiry, driver.compliance?.dbsUpdateService),
                          driver.compliance?.dbsUpdateService
                        )}
                      </span>
                    </div>
                    <div className="driver-compliance-item">
                      <p className="driver-compliance-item__label">Safeguarding</p>
                      <p className="driver-compliance-item__date">
                        {formatExpiry(driver.compliance?.safeguardingExpiry)}
                      </p>
                      <span
                        className={expiryTagClass(getExpiryStatus(driver.compliance?.safeguardingExpiry))}
                      >
                        {expiryStatusLabel(getExpiryStatus(driver.compliance?.safeguardingExpiry))}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="driver-documents">
                  <p className="driver-documents__title">Documents</p>
                  <div className="driver-documents-grid">
                    <div className="driver-document-item">
                      <span className="driver-document-item__label">Driver licence</span>
                      <DocLink url={driver.documents?.driverLicenceUrl} />
                    </div>
                    <div className="driver-document-item">
                      <span className="driver-document-item__label">PH licence</span>
                      <DocLink url={driver.documents?.privateHireLicenceUrl} />
                    </div>
                    <div className="driver-document-item">
                      <span className="driver-document-item__label">MOT</span>
                      <DocLink url={driver.documents?.motDocumentUrl} />
                    </div>
                  </div>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default Drivers;
