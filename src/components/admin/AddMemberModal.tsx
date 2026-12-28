import React, { useState, useEffect, useMemo } from 'react';
import { useEkklesphere } from '../../context/EkklesphereContext';
import { Person, MemberStatus } from '../../types/ekklesphere';
import {
  X,
  UserPlus,
  Check,
  Users,
  MapPin,
  Calendar,
  Heart,
  Shield,
  Loader2,
  AlertCircle,
  Camera,
  Upload,
  ExternalLink,
  Settings,
} from 'lucide-react';
import { MemberAvatar } from '../common/MemberAvatar';
import { getExternalImageOpenUrl, probeImageProxyDiagnostic } from '../../utils/imageUrl';
import { compressImageFile } from '../../utils/imageCompression';
import { CHURCH_PORTFOLIO_OPTIONS, CHURCH_PORTFOLIOS } from '../../constants/portfolios';
import {
  findMatchingChurchGroup,
  mergeSelectableCellGroups,
  mergeSelectableDepartments,
} from '../../utils/settingsConnections';
import {
  BIRTH_MONTH_NAMES,
  deriveMonthOfBirth,
  formatBirthMonthGroupName,
  resolveMemberBirthFields,
} from '../../utils/birthMonth';
import {
  normalizeMemberDepartmentFields,
  resolveMemberDepartments,
} from '../../utils/memberDepartments';
import { MultiDepartmentSelector } from '../common/MultiDepartmentSelector';
import { resolveAutomaticDemographicMinistries } from '../../utils/demographicMinistries';
import {
  MEMBER_STATUS_OPTIONS,
  getMemberStatusMeta,
  normalizeMemberStatus,
} from '../../shared/memberStatus';
import { findExistingMemberDuplicate } from '../../shared/duplicateDetection';

interface AddMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMemberAdded?: (member: Person) => void;
  initialData?: Person | null;
}

const COMMON_CELL_GROUPS = [
  'General Congregation',
  'Main Sanctuary Cell',
  'Choir & Music Ministry',
  'Youth & Young Adults',
  'Ushers & Greeters',
  'Men’s Fellowship',
  'Women’s Fellowship',
  'Media & Tech Team',
  'Children’s Ministry Workers',
];

const COMMON_DEPARTMENTS = [
  'General Congregation',
  'Choir & Music Ministry',
  'Ushering Ministry',
  'Media & IT Team',
  'Hospitality & Greeters',
  'Children Ministry',
  'Finance & Audit',
  'Protocol & Security',
  'Evangelism & Outreach',
];

export const COMMON_DESIGNATIONS = [
  ...CHURCH_PORTFOLIOS,
  'Other',
] as const;

export const AddMemberModal: React.FC<AddMemberModalProps> = ({
  isOpen,
  onClose,
  onMemberAdded,
  initialData,
}) => {
  const { members, addMember, updateMember, showToast, churchGroups, systemSettings, requestOpenSettings } = useEkklesphere();

  const [activeTab, setActiveTab] = useState<'basic' | 'location' | 'church' | 'family' | 'spiritual'>('basic');

  const cellGroupOptions = useMemo(() => {
    const merged = mergeSelectableCellGroups(churchGroups, [], COMMON_CELL_GROUPS);
    const set = new Set<string>(merged);
    if (initialData?.homeCellGroup) set.add(initialData.homeCellGroup);
    if (initialData?.groupName) set.add(initialData.groupName);
    return Array.from(set);
  }, [churchGroups, initialData]);

  const departmentOptions = useMemo(() => {
    const merged = mergeSelectableDepartments(churchGroups, [], COMMON_DEPARTMENTS);
    const set = new Set<string>(merged);
    if (initialData) {
      resolveMemberDepartments(initialData).forEach((d) => set.add(d));
    }
    return Array.from(set);
  }, [churchGroups, initialData]);

  // 1. Identity & Contact
  const [firstName, setFirstName] = useState(initialData?.firstName || '');
  const [middleName, setMiddleName] = useState(initialData?.middleName || '');
  const [lastName, setLastName] = useState(initialData?.lastName || '');
  const [memberId, setMemberId] = useState(initialData?.memberId || '');
  const [gender, setGender] = useState(initialData?.gender || 'male');
  const [dateOfBirth, setDateOfBirth] = useState(initialData?.dateOfBirth || '');
  const [monthOfBirth, setMonthOfBirth] = useState(
    () =>
      resolveMemberBirthFields({
        dateOfBirth: initialData?.dateOfBirth,
        monthOfBirth: initialData?.monthOfBirth,
        birthMonthGroup: initialData?.birthMonthGroup,
      }).monthOfBirth || ''
  );
  const [phone, setPhone] = useState(initialData?.phoneE164 || '');
  const [email, setEmail] = useState(initialData?.email || '');

  // 2. Location & Residence
  const [placeOfResidence, setPlaceOfResidence] = useState(initialData?.placeOfResidence || '');
  const [specificLocation, setSpecificLocation] = useState(initialData?.specificLocation || '');
  const [residentialDigitalAddress, setResidentialDigitalAddress] = useState(
    initialData?.residentialDigitalAddress || ''
  );
  const [hometown, setHometown] = useState(initialData?.hometown || '');

  // 3. Church & Squads
  const [homeCellGroup, setHomeCellGroup] = useState(
    initialData?.homeCellGroup || initialData?.groupName || cellGroupOptions[0] || 'General Congregation'
  );
  const [squads, setSquads] = useState(initialData?.squads || '');
  const [departments, setDepartments] = useState<string[]>(() =>
    resolveMemberDepartments(initialData)
  );

  // Designation / Portfolio dropdown state & custom fallback
  const initialOfficer = initialData?.officerName || initialData?.designation || 'Member';
  const matchedPredefined = COMMON_DESIGNATIONS.find(
    (d) => d.toLowerCase() === initialOfficer.trim().toLowerCase()
  );
  const [officerName, setOfficerName] = useState<string>(
    matchedPredefined || (initialData?.officerName || initialData?.designation ? 'Other' : 'Member')
  );
  const [customOfficerName, setCustomOfficerName] = useState<string>(
    matchedPredefined ? '' : (initialData?.officerName || initialData?.designation || '')
  );

  const [occupation, setOccupation] = useState(initialData?.occupation || '');
  const [remarks, setRemarks] = useState(initialData?.remarks || initialData?.notes || '');
  const [status, setStatus] = useState<MemberStatus>(
    initialData ? normalizeMemberStatus(initialData.status) : 'member'
  );
  const [autoCheckinOptedIn, setAutoCheckinOptedIn] = useState(
    initialData ? initialData.autoCheckinOptedIn : !systemSettings.requireExplicitConsent
  );

  // 4. Family & Emergency
  const [maritalStatus, setMaritalStatus] = useState(initialData?.maritalStatus || 'Single');
  const [spouseName, setSpouseName] = useState(initialData?.spouseName || '');
  const [numberOfChildren, setNumberOfChildren] = useState<number>(initialData?.numberOfChildren ?? 0);
  const [emergencyContactPerson, setEmergencyContactPerson] = useState(
    initialData?.emergencyContactPerson || ''
  );
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(
    initialData?.emergencyContactPhone || ''
  );
  const [imageUrl, setImageUrl] = useState(initialData?.imageUrl || '');

  // 5. Spiritual Milestones
  const [dateOfSalvation, setDateOfSalvation] = useState(initialData?.dateOfSalvation || '');
  const [dateOfBaptism, setDateOfBaptism] = useState(initialData?.dateOfBaptism || '');
  const [dateOfMarriage, setDateOfMarriage] = useState(initialData?.dateOfMarriage || '');
  const [dateOfMembership, setDateOfMembership] = useState(
    initialData?.dateOfMembership || initialData?.joinedOn || new Date().toISOString().split('T')[0]
  );

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [savingMode, setSavingMode] = useState<'close' | 'another' | null>(null);
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);
  const [photoDiagnostic, setPhotoDiagnostic] = useState<string | null>(null);

  useEffect(() => {
    setPhotoDiagnostic(null);
  }, [imageUrl]);

  const handlePhotoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setSubmitError('Please select a valid JPG, PNG, or WebP image file.');
      return;
    }

    setIsProcessingPhoto(true);
    setSubmitError(null);
    try {
      const compressedDataUrl = await compressImageFile(file, {
        maxDimension: 256,
        maxDataUrlBytes: 28000,
        initialQuality: 0.82,
        square: true,
      });
      setImageUrl(compressedDataUrl);
    } catch {
      setSubmitError('Unable to decode selected image file.');
    } finally {
      setIsProcessingPhoto(false);
      e.target.value = '';
    }
  };

  const resetFormFields = (source?: Person | null) => {
    setActiveTab('basic');
    setErrors({});
    setSubmitError(null);
    setSavingMode(null);

    setFirstName(source?.firstName || '');
    setMiddleName(source?.middleName || '');
    setLastName(source?.lastName || '');
    setMemberId(source?.memberId || '');
    setGender(source?.gender || 'male');
    setDateOfBirth(source?.dateOfBirth || '');
    setMonthOfBirth(
      resolveMemberBirthFields({
        dateOfBirth: source?.dateOfBirth,
        monthOfBirth: source?.monthOfBirth,
        birthMonthGroup: source?.birthMonthGroup,
      }).monthOfBirth || ''
    );
    setPhone(source?.phoneE164 || '');
    setEmail(source?.email || '');

    setPlaceOfResidence(source?.placeOfResidence || '');
    setSpecificLocation(source?.specificLocation || '');
    setResidentialDigitalAddress(source?.residentialDigitalAddress || '');
    setHometown(source?.hometown || '');

    setHomeCellGroup(source?.homeCellGroup || source?.groupName || cellGroupOptions[0] || 'General Congregation');
    setSquads(source?.squads || '');
    setDepartments(resolveMemberDepartments(source));

    const srcOfficer = source?.officerName || source?.designation || 'Member';
    const matched = COMMON_DESIGNATIONS.find(
      (d) => d.toLowerCase() === srcOfficer.trim().toLowerCase()
    );
    setOfficerName(matched || (source?.officerName || source?.designation ? 'Other' : 'Member'));
    setCustomOfficerName(matched ? '' : (source?.officerName || source?.designation || ''));

    setOccupation(source?.occupation || '');
    setRemarks(source?.remarks || source?.notes || '');
    setStatus(source ? normalizeMemberStatus(source.status) : 'member');
    setAutoCheckinOptedIn(source ? source.autoCheckinOptedIn : !systemSettings.requireExplicitConsent);

    setMaritalStatus(source?.maritalStatus || 'Single');
    setSpouseName(source?.spouseName || '');
    setNumberOfChildren(source?.numberOfChildren ?? 0);
    setEmergencyContactPerson(source?.emergencyContactPerson || '');
    setEmergencyContactPhone(source?.emergencyContactPhone || '');
    setImageUrl(source?.imageUrl || '');

    setDateOfSalvation(source?.dateOfSalvation || '');
    setDateOfBaptism(source?.dateOfBaptism || '');
    setDateOfMarriage(source?.dateOfMarriage || '');
    setDateOfMembership(
      source?.dateOfMembership || source?.joinedOn || new Date().toISOString().split('T')[0]
    );
  };

  const duplicateMatch = useMemo(
    () =>
      findExistingMemberDuplicate(
        members,
        {
          firstName,
          lastName,
          phone,
          email,
          memberId,
        },
        {
          excludeId: initialData?.id,
          context: status === 'visitor' ? 'visitor' : 'member',
        }
      ),
    [members, firstName, lastName, phone, email, memberId, initialData?.id, status]
  );
  const isExactDuplicate = duplicateMatch.isDuplicate && duplicateMatch.severity === 'exact';

  useEffect(() => {
    if (isOpen) {
      resetFormFields(initialData);
    }
  }, [isOpen, initialData]);

  if (!isOpen) return null;

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!firstName.trim()) newErrors.firstName = 'First name is required';
    if (!lastName.trim()) newErrors.lastName = 'Last name is required';
    if (!phone.trim()) {
      newErrors.phone = 'Phone number is required';
    } else {
      const cleanPhone = phone.replace(/[\s\-()]/g, '');
      if (cleanPhone.length < 9) {
        newErrors.phone = 'Please enter a valid phone number';
      }
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      newErrors.email = 'Please enter a valid email address';
    }
    if (isExactDuplicate) {
      if (duplicateMatch.matchedBy === 'phone') {
        newErrors.phone = duplicateMatch.message;
      } else if (duplicateMatch.matchedBy === 'email') {
        newErrors.email = duplicateMatch.message;
      } else {
        newErrors.memberId = duplicateMatch.message;
      }
    }

    // Designation validation
    const resolvedOfficer = officerName === 'Other' ? customOfficerName.trim() : officerName.trim();
    if (!resolvedOfficer) {
      newErrors.officerName = 'Designation is required';
    }

    setErrors(newErrors);

    if (Object.keys(newErrors).length > 0) {
      if (newErrors.firstName || newErrors.lastName || newErrors.phone || newErrors.email) {
        setActiveTab('basic');
      } else if (newErrors.officerName) {
        setActiveTab('church');
      }
      const firstErrorMsg = Object.values(newErrors)[0];
      setSubmitError(firstErrorMsg);
      return false;
    }

    setSubmitError(null);
    return true;
  };

  const formatE164 = (raw: string) => {
    let clean = raw.trim().replace(/[\s\-()]/g, '');
    if (clean.startsWith('0')) {
      clean = '+233' + clean.slice(1);
    } else if (!clean.startsWith('+')) {
      clean = '+233' + clean;
    }
    return clean;
  };

  const generateDefaultMemberCode = () => {
    const rawChurch = (systemSettings?.churchName || 'CHURCH').trim();
    const prefix =
      rawChurch
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 4) || 'MEM';
    return `${prefix}-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`;
  };

  const handleSubmit = async (e?: React.FormEvent, addAnother: boolean = false) => {
    if (e) e.preventDefault();
    if (savingMode !== null) return;
    if (!validate()) return;

    const finalPhone = formatE164(phone);
    const generatedId = memberId.trim() || generateDefaultMemberCode();
    const finalOfficer = officerName === 'Other' ? customOfficerName.trim() : officerName.trim();

    const resolvedBirth = resolveMemberBirthFields({
      dateOfBirth: dateOfBirth || undefined,
      monthOfBirth: monthOfBirth || undefined,
    });

    const deptFields = normalizeMemberDepartmentFields({ departments });
    const memberPayload: Partial<Person> = {
      firstName: firstName.trim(),
      middleName: middleName.trim() || undefined,
      lastName: lastName.trim(),
      specificLocation: specificLocation.trim() || undefined,
      remarks: remarks.trim() || undefined,
      memberId: generatedId,
      squads: squads.trim() || undefined,
      department: deptFields.department,
      departments: deptFields.departments,
      officerName: finalOfficer || 'Member',
      designation: finalOfficer || 'Member',
      gender,
      dateOfBirth: dateOfBirth || undefined,
      phoneE164: finalPhone,
      phoneNumber: finalPhone,
      placeOfResidence: placeOfResidence.trim() || undefined,
      residentialDigitalAddress: residentialDigitalAddress.trim() || undefined,
      hometown: hometown.trim() || undefined,
      occupation: occupation.trim() || undefined,
      homeCellGroup: homeCellGroup.trim(),
      groupName: homeCellGroup.trim(),
      monthOfBirth: resolvedBirth.monthOfBirth,
      birthMonthGroup: resolvedBirth.birthMonthGroup,
      maritalStatus,
      spouseName: maritalStatus === 'Married' ? spouseName.trim() || undefined : undefined,
      numberOfChildren: Number(numberOfChildren) || 0,
      emergencyContactPerson: emergencyContactPerson.trim() || undefined,
      emergencyContactPhone: emergencyContactPhone.trim() || undefined,
      imageUrl: imageUrl.trim() || undefined,
      dateOfBaptism: dateOfBaptism || undefined,
      dateOfMarriage: dateOfMarriage || undefined,
      dateOfSalvation: dateOfSalvation || undefined,
      dateOfMembership: dateOfMembership || new Date().toISOString().split('T')[0],
      email: email.trim() || undefined,
      status,
      autoCheckinOptedIn,
      notes: remarks.trim() || undefined,
    };

    setSavingMode(addAnother ? 'another' : 'close');
    setSubmitError(null);

    try {
      if (initialData) {
        await updateMember(initialData.id, memberPayload);
        setSavingMode(null);
        onClose();
      } else {
        const created = await addMember(
          memberPayload as Omit<Person, 'id' | 'tenantId' | 'avatarInitials' | 'joinedOn'>
        );
        if (onMemberAdded) onMemberAdded(created);
        setSavingMode(null);

        if (addAnother) {
          // Reset member-specific fields while keeping cell group & departments handy for batch entry
          const preservedCell = homeCellGroup;
          const preservedDepts = departments;
          resetFormFields(null);
          setHomeCellGroup(preservedCell);
          setDepartments(preservedDepts);
          showToast(`${created.firstName} ${created.lastName} saved to database! Ready for next member.`);
        } else {
          onClose();
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not save member to database.';
      setSubmitError(msg);
      showToast(msg);
      setSavingMode(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl sm:rounded-3xl w-full max-w-3xl xl:max-w-4xl max-h-[94dvh] sm:max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden min-w-0">
        {/* Modal Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between gap-3 shrink-0 bg-slate-50/50 dark:bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl sm:rounded-2xl bg-[#6D5CF2]/10 dark:bg-[#6D5CF2]/20 flex items-center justify-center text-[#6D5CF2] shrink-0">
              <UserPlus className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                {initialData ? 'Edit Member Record' : 'Register New Church Member'}
              </h2>
              <p className="text-[11px] sm:text-xs text-[#666A86] dark:text-[#A9ACC8] truncate">
                Complete 28-field demographic, church & spiritual profile
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close member modal"
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Category Navigation */}
        <div className="flex items-center gap-1.5 px-3 sm:px-5 py-2.5 border-b border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#14142E] overflow-x-auto shrink-0 scrollbar-none">
          {[
            { id: 'basic', label: '1. Identity & Contact', icon: Users },
            { id: 'location', label: '2. Residence & GPS', icon: MapPin },
            { id: 'church', label: '3. Church & Squads', icon: Shield },
            { id: 'family', label: '4. Family & Emergency', icon: Heart },
            { id: 'spiritual', label: '5. Spiritual Dates', icon: Calendar },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`min-h-[36px] flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#6D5CF2] text-white shadow-xs'
                    : 'text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {duplicateMatch.isDuplicate && !submitError && (
          <div
            className={`mx-4 sm:mx-5 mt-3 px-3.5 py-2.5 rounded-xl border flex items-start gap-2 text-xs shrink-0 ${
              isExactDuplicate
                ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200'
                : 'bg-[#F3F1FF] dark:bg-[#232046] border-[#6D5CF2]/30 text-[#1D1B3A] dark:text-[#E8E6FF]'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div>
              <span className="font-bold block">
                {isExactDuplicate
                  ? duplicateMatch.isVisitor
                    ? 'Duplicate detected — visitor already exists'
                    : 'Duplicate detected — member already exists'
                  : 'Possible duplicate name'}
              </span>
              <span className="text-[11px] opacity-90">{duplicateMatch.message}</span>
            </div>
          </div>
        )}

        {submitError && (
          <div className="mx-4 sm:mx-5 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 flex items-center gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400 shrink-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{submitError}</span>
          </div>
        )}

        {/* Modal Form Body */}
        <form noValidate onSubmit={(e) => handleSubmit(e, false)} className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4">
          {/* TAB 1: IDENTITY & CONTACT */}
          {activeTab === 'basic' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    FIRST NAME <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(e) => {
                      setFirstName(e.target.value);
                      if (errors.firstName) setErrors((prev) => ({ ...prev, firstName: '' }));
                    }}
                    placeholder="e.g. Kwame"
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                      errors.firstName
                        ? 'border-rose-500 focus:ring-rose-500'
                        : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                    } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2`}
                  />
                  {errors.firstName && <span className="text-[10px] text-rose-500">{errors.firstName}</span>}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    MIDDLE NAME
                  </label>
                  <input
                    type="text"
                    value={middleName}
                    onChange={(e) => setMiddleName(e.target.value)}
                    placeholder="e.g. Kofi"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    LASTNAME <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => {
                      setLastName(e.target.value);
                      if (errors.lastName) setErrors((prev) => ({ ...prev, lastName: '' }));
                    }}
                    placeholder="Surname / Family name"
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                      errors.lastName
                        ? 'border-rose-500 focus:ring-rose-500'
                        : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                    } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2`}
                  />
                  {errors.lastName && <span className="text-[10px] text-rose-500">{errors.lastName}</span>}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    PHONE NUMBER <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => {
                      setPhone(e.target.value);
                      if (errors.phone) setErrors((prev) => ({ ...prev, phone: '' }));
                    }}
                    placeholder="024 123 4567"
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                      errors.phone
                        ? 'border-rose-500 focus:ring-rose-500'
                        : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                    } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2`}
                  />
                  {errors.phone && <span className="text-[10px] text-rose-500">{errors.phone}</span>}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    ID (MEMBERSHIP CARD)
                  </label>
                  <input
                    type="text"
                    value={memberId}
                    onChange={(e) => {
                      setMemberId(e.target.value);
                      if (errors.memberId) setErrors((prev) => ({ ...prev, memberId: '' }));
                    }}
                    placeholder="MEM-2026-001"
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                      errors.memberId
                        ? 'border-rose-500 focus:ring-rose-500'
                        : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                    } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none font-mono focus:ring-2`}
                  />
                  {errors.memberId && <span className="text-[10px] text-rose-500">{errors.memberId}</span>}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    GENDER
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    DATE OF BIRTH
                  </label>
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={(e) => {
                      const nextDob = e.target.value;
                      setDateOfBirth(nextDob);
                      const derived = deriveMonthOfBirth(nextDob, undefined);
                      if (derived) {
                        setMonthOfBirth(derived);
                      } else if (!nextDob) {
                        setMonthOfBirth('');
                      }
                    }}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    MONTH OF BIRTH
                  </label>
                  <select
                    aria-label="Month of birth"
                    value={deriveMonthOfBirth(dateOfBirth, monthOfBirth) || ''}
                    disabled={Boolean(deriveMonthOfBirth(dateOfBirth, undefined))}
                    onChange={(e) => setMonthOfBirth(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2] disabled:opacity-80"
                  >
                    <option value="">Select month...</option>
                    {BIRTH_MONTH_NAMES.map((mName) => (
                      <option key={mName} value={mName}>
                        {mName}
                      </option>
                    ))}
                  </select>
                  {(() => {
                    const resolved = resolveMemberBirthFields({ dateOfBirth, monthOfBirth });
                    const groupLabel = formatBirthMonthGroupName(resolved.monthOfBirth);
                    return (
                      <span className="block text-[10px] text-[#6D5CF2] dark:text-[#9D90FF] font-semibold mt-1 truncate">
                        {groupLabel
                          ? `Auto Group: ${groupLabel}`
                          : 'Set Date of Birth or Month to auto-assign group'}
                      </span>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    EMAIL ADDRESS
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (errors.email) setErrors((prev) => ({ ...prev, email: '' }));
                    }}
                    placeholder="member@domain.org"
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                      errors.email
                        ? 'border-rose-500 focus:ring-rose-500'
                        : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                    } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2`}
                  />
                  {errors.email && <span className="text-[10px] text-rose-500">{errors.email}</span>}
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F6F7FC] dark:bg-[#1D1D3D]/80 border border-[#E9EBF5] dark:border-[#2D2D55] grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label
                    htmlFor="member-status-select"
                    className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1"
                  >
                    MEMBERSHIP STATUS
                  </label>
                  <select
                    id="member-status-select"
                    aria-label="Membership status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as MemberStatus)}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2] cursor-pointer"
                  >
                    {MEMBER_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-[11px] text-[#5B5F7A] dark:text-[#A9ACC8] leading-relaxed">
                  <div className="flex items-center gap-1.5 mb-1">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        getMemberStatusMeta(status).badgeClass
                      }`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${getMemberStatusMeta(status).dotClass}`} />
                      <span>{getMemberStatusMeta(status).label}</span>
                    </span>
                  </div>
                  <p>{getMemberStatusMeta(status).description}. Inactive, Backsliders, and Stopped Church members are separated from Active Members and excluded from regular service absentee streaks.</p>
                </div>
              </div>

              {!initialData && (
                <div className="p-3 rounded-2xl bg-[#F6F7FC] dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] text-[#5B5F7A] dark:text-[#A9ACC8]">
                  <span className="font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">Member Portal Access:</span>{' '}
                  Onboarded members with a phone number or email address automatically receive a Member account with a temporary generic password they can change on sign-in.
                </div>
              )}
            </div>
          )}

          {/* TAB 2: RESIDENCE & LOCATION */}
          {activeTab === 'location' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    PLACE OF RESIDENCE
                  </label>
                  <input
                    type="text"
                    value={placeOfResidence}
                    onChange={(e) => setPlaceOfResidence(e.target.value)}
                    placeholder="e.g. City Center"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    RESIDENTIAL/DIGITAL ADDRESS (GhanaPost GPS)
                  </label>
                  <input
                    type="text"
                    value={residentialDigitalAddress}
                    onChange={(e) => setResidentialDigitalAddress(e.target.value)}
                    placeholder="AK-000-0000"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] font-mono outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    SPECIFIC LOCATION (Landmark / Area)
                  </label>
                  <input
                    type="text"
                    value={specificLocation}
                    onChange={(e) => setSpecificLocation(e.target.value)}
                    placeholder="Nearest landmark or junction"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    HOMETOWN
                  </label>
                  <input
                    type="text"
                    value={hometown}
                    onChange={(e) => setHometown(e.target.value)}
                    placeholder="e.g. Akuapem Akropong, Kumasi"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: CHURCH & SQUADS */}
          {activeTab === 'church' && (
            <div className="space-y-4">
              {(() => {
                const autoDemographic = resolveAutomaticDemographicMinistries({
                  gender,
                  dateOfBirth,
                });
                const { cellOrFellowshipGroup, ministryGroups } = findMatchingChurchGroup(churchGroups, {
                  homeCellGroup,
                  groupName: homeCellGroup,
                  department: departments,
                  gender,
                  dateOfBirth,
                });
                return (
                  <div className="min-w-0 space-y-3.5">
                    <div className="min-w-0">
                      <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                        HOME CELL GROUP
                      </label>
                      <select
                        value={homeCellGroup}
                        onChange={(e) => setHomeCellGroup(e.target.value)}
                        className="w-full min-w-0 min-h-[40px] sm:min-h-[38px] px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                      >
                        {cellGroupOptions.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                      {cellOrFellowshipGroup && (
                        <p className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] mt-1">
                          Leader: <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">{cellOrFellowshipGroup.leaderName}</strong>
                          {cellOrFellowshipGroup.meetingDay ? ` · ${cellOrFellowshipGroup.meetingDay}` : ''}
                        </p>
                      )}
                    </div>

                    <div className="w-full min-w-0 space-y-2.5">
                      <MultiDepartmentSelector
                        idPrefix="admin-member-depts"
                        label="DEPARTMENTS & MINISTRIES (SELECT ONE OR MORE)"
                        value={departments}
                        onChange={setDepartments}
                        options={departmentOptions}
                      />

                      <div className="w-full min-w-0 p-3 rounded-xl bg-slate-50 dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 text-[10px] font-bold uppercase tracking-wider text-[#666A86] dark:text-[#A9ACC8]">
                          <span className="min-w-0">Automatic Ministries (Gender &amp; Under 35)</span>
                          {!dateOfBirth && (
                            <span className="font-normal normal-case text-amber-600 dark:text-amber-400">
                              Add Date of Birth to check Youth (&lt;35)
                            </span>
                          )}
                        </div>
                        {autoDemographic.ministries.length > 0 ? (
                          <div className="flex flex-wrap gap-1.5">
                            {autoDemographic.ministries.map((am) => (
                              <span
                                key={am.kind}
                                className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-lg text-[11px] font-bold border ${
                                  am.kind === 'youth'
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                    : am.kind === 'women'
                                    ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25'
                                    : 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25'
                                }`}
                              >
                                <Check className="w-3 h-3 shrink-0" />
                                <span className="truncate">{am.name}</span>
                                <span className="opacity-75 font-medium shrink-0">({am.reason})</span>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] leading-relaxed">
                            Select Male/Female or a Date of Birth under 35 to auto-assign demographic wings.
                          </p>
                        )}
                      </div>

                      {ministryGroups.length > 0 && (
                        <div className="space-y-0.5">
                          {ministryGroups.map((mg) => (
                            <p key={mg.id} className="text-[10px] text-[#666A86] dark:text-[#A9ACC8] break-words">
                              {mg.name} Head:{' '}
                              <strong className="text-[#1D1B3A] dark:text-[#F2F2FA]">{mg.leaderName}</strong>
                              {mg.meetingDay ? ` · ${mg.meetingDay}` : ''}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                      <span className="min-w-0 leading-snug">Lists stay synchronized with active groups in System Settings.</span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          requestOpenSettings('groups');
                        }}
                        className="inline-flex items-center gap-1 font-bold text-[#6D5CF2] dark:text-[#8C7DFF] hover:underline cursor-pointer shrink-0 self-start sm:self-auto"
                      >
                        <Settings className="w-3 h-3 shrink-0" />
                        <span>Manage Ministries &amp; Cells</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    SQUADS
                  </label>
                  <input
                    type="text"
                    value={squads}
                    onChange={(e) => setSquads(e.target.value)}
                    placeholder="e.g. Squad Alpha, Praisers"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    CHURCH PORTFOLIO / DESIGNATION <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={officerName}
                    onChange={(e) => {
                      setOfficerName(e.target.value);
                      if (errors.officerName) {
                        setErrors((prev) => ({ ...prev, officerName: '' }));
                      }
                    }}
                    className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                      errors.officerName
                        ? 'border-rose-500 focus:ring-rose-500 ring-1 ring-rose-500'
                        : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                    } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 cursor-pointer font-medium transition-all`}
                  >
                    {CHURCH_PORTFOLIO_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                    <option value="Other">Other (Specify Custom...)</option>
                  </select>

                  {officerName === 'Other' && (
                    <div className="mt-2 animate-in fade-in slide-in-from-top-1 duration-150">
                      <input
                        type="text"
                        value={customOfficerName}
                        onChange={(e) => {
                          setCustomOfficerName(e.target.value);
                          if (errors.officerName) {
                            setErrors((prev) => ({ ...prev, officerName: '' }));
                          }
                        }}
                        placeholder="Type custom designation (e.g. Protocol Lead)"
                        className={`w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border ${
                          errors.officerName
                            ? 'border-rose-500 focus:ring-rose-500 ring-1 ring-rose-500'
                            : 'border-[#E9EBF5] dark:border-[#2D2D55] focus:ring-[#6D5CF2]'
                        } text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2`}
                      />
                    </div>
                  )}

                  {errors.officerName && (
                    <span className="text-[10px] text-rose-500 mt-1 block font-semibold">
                      {errors.officerName}
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    OCCUPATION
                  </label>
                  <input
                    type="text"
                    value={occupation}
                    onChange={(e) => setOccupation(e.target.value)}
                    placeholder="e.g. Civil Engineer, Teacher"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                  REMARKS / PASTORAL NOTES
                </label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Additional pastoral notes or special responsibilities..."
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                />
              </div>
            </div>
          )}

          {/* TAB 4: FAMILY & EMERGENCY */}
          {activeTab === 'family' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    MARITAL STATUS
                  </label>
                  <select
                    value={maritalStatus}
                    onChange={(e) => setMaritalStatus(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  >
                    <option value="Single">Single</option>
                    <option value="Married">Married</option>
                    <option value="Widowed">Widowed</option>
                    <option value="Divorced">Divorced</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    NAME OF SPOUSE
                  </label>
                  <input
                    type="text"
                    disabled={maritalStatus !== 'Married'}
                    value={spouseName}
                    onChange={(e) => setSpouseName(e.target.value)}
                    placeholder="Spouse full name"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2] disabled:opacity-40"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    NUMBER OF CHILDREN
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={numberOfChildren}
                    onChange={(e) => setNumberOfChildren(parseInt(e.target.value, 10) || 0)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    NAME OF PERSON TO CONTACT IN CASE OF EMERGENCY
                  </label>
                  <input
                    type="text"
                    value={emergencyContactPerson}
                    onChange={(e) => setEmergencyContactPerson(e.target.value)}
                    placeholder="Emergency contact full name"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    EMERGENCY (Phone / Contact)
                  </label>
                  <input
                    type="tel"
                    value={emergencyContactPhone}
                    onChange={(e) => setEmergencyContactPhone(e.target.value)}
                    placeholder="+233 24 411 2233"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] font-mono outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                  IMAGE (Member Photo Upload or URL)
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
                  <MemberAvatar
                    src={imageUrl || undefined}
                    name={`${firstName} ${lastName}`.trim() || 'Member'}
                    initials={`${firstName[0] || 'M'}${lastName[0] || 'B'}`.toUpperCase()}
                    sizeClass="w-14 h-14"
                    textClass="text-base font-bold"
                    onImageStatusChange={(imgStatus) => {
                      if (imgStatus === 'loaded' || imgStatus === 'idle') {
                        setPhotoDiagnostic(null);
                      } else if (imgStatus === 'failed' && imageUrl.trim()) {
                        probeImageProxyDiagnostic(imageUrl).then((msg) => {
                          setPhotoDiagnostic(
                            msg || 'Could not load a preview from this URL. Check that the link points directly to a public image.'
                          );
                        });
                      }
                    }}
                  />
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#6D5CF2] hover:bg-[#5b4be0] text-white text-xs font-bold cursor-pointer transition-colors">
                        {isProcessingPhoto ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>{isProcessingPhoto ? 'Processing...' : 'Upload Photo'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handlePhotoFileUpload}
                          className="sr-only"
                        />
                      </label>
                      {imageUrl && (
                        <button
                          type="button"
                          onClick={() => setImageUrl('')}
                          className="px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#1D1D3D] border border-rose-200 dark:border-rose-900/50 text-rose-600 dark:text-rose-400 text-xs font-bold hover:bg-rose-50 cursor-pointer"
                        >
                          Remove Photo
                        </button>
                      )}
                      {!imageUrl && (
                        <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] flex items-center gap-1">
                          <Camera className="w-3 h-3" />
                          <span>Or paste an image link below</span>
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={imageUrl.startsWith('data:image/') ? 'Uploaded portrait image attached' : imageUrl}
                        readOnly={imageUrl.startsWith('data:image/')}
                        onChange={(e) => setImageUrl(e.target.value)}
                        placeholder="https://.../photo.jpg (or Google Drive / Dropbox link)"
                        className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                      />
                      {(() => {
                        const openHref = getExternalImageOpenUrl(imageUrl);
                        if (!openHref) return null;
                        return (
                          <a
                            href={openHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#6D5CF2] dark:text-[#9D90FF] text-xs font-bold hover:bg-slate-50 dark:hover:bg-white/5 shrink-0"
                            title="Open image URL in a new tab"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open</span>
                          </a>
                        );
                      })()}
                    </div>
                    {photoDiagnostic && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 rounded-xl px-2.5 py-1.5 flex items-start gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{photoDiagnostic}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: SPIRITUAL MILESTONES */}
          {activeTab === 'spiritual' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    DATE OF SALVATION
                  </label>
                  <input
                    type="date"
                    value={dateOfSalvation}
                    onChange={(e) => setDateOfSalvation(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    DATE OF BAPTISM
                  </label>
                  <input
                    type="date"
                    value={dateOfBaptism}
                    onChange={(e) => setDateOfBaptism(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    DATE OF MARRIAGE
                  </label>
                  <input
                    type="date"
                    value={dateOfMarriage}
                    onChange={(e) => setDateOfMarriage(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                    DATE OF MEMBERSHIP
                  </label>
                  <input
                    type="date"
                    value={dateOfMembership}
                    onChange={(e) => setDateOfMembership(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                  />
                </div>
              </div>

              {/* Proximity Auto Check-in Consent */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-white/[0.02] border border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between">
                <div>
                  <b className="text-xs text-[#1D1B3A] dark:text-[#F2F2FA] block">
                    Proximity Auto Check-in Consent (Ghana Act 843)
                  </b>
                  <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    {systemSettings.requireExplicitConsent
                      ? 'Strict Explicit Consent active in Settings: leave unchecked until member taps Agree & Opt In on their pass.'
                      : 'Member explicitly consents to automated geofence and BLE beacon arrival detection.'}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={autoCheckinOptedIn}
                  onChange={(e) => setAutoCheckinOptedIn(e.target.checked)}
                  className="w-4 h-4 rounded text-[#6D5CF2] focus:ring-[#6D5CF2]"
                />
              </div>
            </div>
          )}

          {/* Form Footer Action Buttons */}
          <div className="pt-4 border-t border-[#E9EBF5] dark:border-[#2D2D55] flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeTab !== 'basic' && (
                <button
                  type="button"
                  onClick={() => {
                    const allTabs: ('basic' | 'location' | 'church' | 'family' | 'spiritual')[] = [
                      'basic',
                      'location',
                      'church',
                      'family',
                      'spiritual',
                    ];
                    const idx = allTabs.indexOf(activeTab);
                    if (idx > 0) setActiveTab(allTabs[idx - 1]);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5 cursor-pointer"
                >
                  Previous
                </button>
              )}
              {activeTab !== 'spiritual' && (
                <button
                  type="button"
                  onClick={() => {
                    const allTabs: ('basic' | 'location' | 'church' | 'family' | 'spiritual')[] = [
                      'basic',
                      'location',
                      'church',
                      'family',
                      'spiritual',
                    ];
                    const idx = allTabs.indexOf(activeTab);
                    if (idx < allTabs.length - 1) setActiveTab(allTabs[idx + 1]);
                  }}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold text-[#6D5CF2] bg-[#EFEDFF] dark:bg-[#2A2A55] cursor-pointer"
                >
                  Next Step
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingMode !== null}
                onClick={onClose}
                className="min-h-[40px] sm:min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5 disabled:opacity-50 cursor-pointer"
              >
                Cancel
              </button>

              {!initialData && (
                <button
                  type="button"
                  disabled={savingMode !== null}
                  onClick={(e) => handleSubmit(e, true)}
                  className="min-h-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] dark:text-[#8C7DFF] hover:bg-[#E2DEFF] active:scale-[0.98] disabled:opacity-60 transition-all cursor-pointer"
                >
                  {savingMode === 'another' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save & Add Another</span>
                  )}
                </button>
              )}

              <button
                type="submit"
                disabled={savingMode !== null}
                className="min-h-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-[#6D5CF2] text-white hover:bg-[#5b4be0] active:scale-[0.98] disabled:opacity-60 shadow-sm transition-all cursor-pointer"
              >
                {savingMode === 'close' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>{initialData ? 'Update Member' : 'Register Member'}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
