// components/VehicleModal.tsx
import React, { useState, useEffect } from 'react';
import { Vehicle } from '../types/types';
import { getExpiryStatus, expiryStatusLabel, expiryStatusClass } from '../utils/driverExpiry';

interface VehicleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (vehicle: Omit<Vehicle, 'id' | 'createdAt'>) => void;
  editingVehicle?: Vehicle | null;
}

const emptyForm = (): Partial<Vehicle> => ({
  registration: '',
  make: '',
  model: '',
  year: '',
  color: '',
  available: true,
  notes: '',
  seats: undefined,
  compliance: {
    motExpiry: '',
    insuranceExpiry: '',
    phLicenceExpiry: '',
    taxExpiry: '',
  },
});

function ExpiryStatusBadge({ value }: { value?: string }) {
  const status = getExpiryStatus(value);
  return (
    <span className={`text-xs px-2 py-0.5 rounded font-medium ${expiryStatusClass(status)}`}>
      {expiryStatusLabel(status)}
    </span>
  );
}

const VehicleModal: React.FC<VehicleModalProps> = ({
  isOpen,
  onClose,
  onSubmit,
  editingVehicle,
}) => {
  const [formData, setFormData] = useState<Partial<Vehicle>>(emptyForm());

  useEffect(() => {
    if (!isOpen) return;
    if (editingVehicle) {
      setFormData({
        ...editingVehicle,
        compliance: {
          motExpiry: editingVehicle.compliance?.motExpiry ?? '',
          insuranceExpiry: editingVehicle.compliance?.insuranceExpiry ?? '',
          phLicenceExpiry: editingVehicle.compliance?.phLicenceExpiry ?? '',
          taxExpiry: editingVehicle.compliance?.taxExpiry ?? '',
        },
      });
    } else {
      setFormData(emptyForm());
    }
  }, [editingVehicle, isOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(formData as Omit<Vehicle, 'id' | 'createdAt'>);
    onClose();
  };

  const handleClose = () => {
    setFormData(emptyForm());
    onClose();
  };

  const updateCompliance = (field: keyof NonNullable<Vehicle['compliance']>, value: string) => {
    setFormData({
      ...formData,
      compliance: {
        motExpiry: formData.compliance?.motExpiry ?? '',
        insuranceExpiry: formData.compliance?.insuranceExpiry ?? '',
        phLicenceExpiry: formData.compliance?.phLicenceExpiry ?? '',
        taxExpiry: formData.compliance?.taxExpiry ?? '',
        [field]: value,
      },
    });
  };

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="modal-content" role="dialog" aria-modal="true" aria-labelledby="vehicle-modal-title" onClick={(event) => event.stopPropagation()}>
        <div className="modal-header">
          <h3 id="vehicle-modal-title" className="modal-title">
            {editingVehicle ? 'Edit vehicle' : 'Add vehicle'}
          </h3>
          <p className="modal-subtitle">
            {editingVehicle ? 'Update vehicle information' : 'Add a new vehicle to the fleet'}
          </p>
        </div>

        <div style={{ maxHeight: 'calc(90vh - 160px)', overflowY: 'auto' }}>
          <form onSubmit={handleSubmit}>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Registration *</label>
                <input
                  type="text"
                  value={formData.registration || ''}
                  onChange={(e) => setFormData({ ...formData, registration: e.target.value.toUpperCase() })}
                  className="form-input uppercase"
                  placeholder="AB12 CDE"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Make *</label>
                  <input
                    type="text"
                    value={formData.make || ''}
                    onChange={(e) => setFormData({ ...formData, make: e.target.value })}
                    className="form-input"
                    placeholder="Toyota"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Model *</label>
                  <input
                    type="text"
                    value={formData.model || ''}
                    onChange={(e) => setFormData({ ...formData, model: e.target.value })}
                    className="form-input"
                    placeholder="Prius"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Year *</label>
                  <input
                    type="text"
                    value={formData.year || ''}
                    onChange={(e) => setFormData({ ...formData, year: e.target.value })}
                    className="form-input"
                    placeholder="2023"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Colour *</label>
                  <input
                    type="text"
                    value={formData.color || ''}
                    onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                    className="form-input"
                    placeholder="White"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Passenger seats</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={formData.seats ?? ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      seats: e.target.value === '' ? undefined : Number(e.target.value),
                    })
                  }
                  className="form-input"
                  placeholder="e.g. 4"
                />
              </div>

              <div className="border-t border-gray-200 pt-4 space-y-3">
                <p className="text-sm font-semibold text-gray-800">Compliance & expiry dates</p>
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">MOT expiry</label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="date"
                        value={formData.compliance?.motExpiry ?? ''}
                        onChange={(e) => updateCompliance('motExpiry', e.target.value)}
                        className="form-input"
                      />
                      <ExpiryStatusBadge value={formData.compliance?.motExpiry} />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Insurance expiry</label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="date"
                        value={formData.compliance?.insuranceExpiry ?? ''}
                        onChange={(e) => updateCompliance('insuranceExpiry', e.target.value)}
                        className="form-input"
                      />
                      <ExpiryStatusBadge value={formData.compliance?.insuranceExpiry} />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">PH vehicle licence expiry</label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="date"
                        value={formData.compliance?.phLicenceExpiry ?? ''}
                        onChange={(e) => updateCompliance('phLicenceExpiry', e.target.value)}
                        className="form-input"
                      />
                      <ExpiryStatusBadge value={formData.compliance?.phLicenceExpiry} />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Road tax expiry</label>
                    <div className="flex items-center gap-2 flex-wrap">
                      <input
                        type="date"
                        value={formData.compliance?.taxExpiry ?? ''}
                        onChange={(e) => updateCompliance('taxExpiry', e.target.value)}
                        className="form-input"
                      />
                      <ExpiryStatusBadge value={formData.compliance?.taxExpiry} />
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Notes</label>
                <textarea
                  value={formData.notes || ''}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className="form-input"
                  rows={2}
                  placeholder="Any additional notes about this vehicle"
                />
              </div>

              <div className="bg-gray-50 p-4 rounded-lg">
                <label className="flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.available || false}
                    onChange={(e) => setFormData({ ...formData, available: e.target.checked })}
                    className="mr-3 w-4 h-4 text-green-600 rounded focus:ring-green-500"
                  />
                  <span className="text-sm font-medium text-gray-700">Available for bookings</span>
                </label>
                <p className="text-xs text-gray-500 mt-1">
                  Uncheck if the vehicle is off fleet, being serviced, or otherwise not available.
                  Stored MOT, insurance, licence or tax dates that have passed are shown for review. They do not change this availability setting or the dates on file.
                </p>
              </div>
            </div>

            <div className="modal-footer">
              <button type="button" onClick={handleClose} className="btn btn-secondary">
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                {editingVehicle ? 'Update vehicle' : 'Add vehicle'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};

export default VehicleModal;
