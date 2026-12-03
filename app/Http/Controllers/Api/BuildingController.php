<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Building;
use App\Models\Department;
use App\Models\User;
use App\Services\BuildingDoors;
use App\Services\GeoPoints;
use App\Services\OpeningHours;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class BuildingController extends Controller
{
    private const HOURS_BELONG_TO_DEPARTMENT = 'Opening hours are set by the staff of the department or office that owns this building.';

    /**
     * List every building with its node count (any logged-in user: the admin
     * map labels buildings and the node form files nodes under them).
     */
    public function index(): JsonResponse
    {
        return response()->json(
            Building::with(['department:id,name,color', 'sharedDepartments:id,name,color,kind'])->withCount('nodes')->orderBy('name')->get()
        );
    }

    /**
     * Label a new building (admin only): either an OSM footprint copied from
     * the base map or an outline drawn by hand for a new building.
     */
    public function store(Request $request): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);

        $validated = $this->validated($request, creating: true);
        $this->assertOfficeDoors($validated['doors'] ?? null, null);
        // Hours, like doors, are the owning department's to set: an admin sets them only while it has none.
        abort_if(
            ($validated['opening_hours'] ?? null) !== null && ($validated['department_id'] ?? null) !== null, 403,
            self::HOURS_BELONG_TO_DEPARTMENT,
        );

        $building = new Building(Arr::except($validated, ['shared_department_ids']));
        $this->followOwner($building);
        $building->created_by = $request->user()->id;
        $building->save();
        $building->sharedDepartments()->sync(array_values(array_diff($validated['shared_department_ids'] ?? [], [(int) $building->department_id])));

        return response()->json($this->present($building), 201);
    }

    public function show(Building $building): JsonResponse
    {
        return response()->json($this->present($building));
    }

    /**
     * Move, reshape, rename or re-floor a building. Admins may edit every
     * building; department staff may edit the buildings filed under their own
     * department, so a building never has to be drawn again just to move it.
     * Only admins can file a building under a different department.
     *
     * Lowering the floor count is refused while nodes still sit on the floors
     * that would vanish, so no office silently ends up on a floor the building
     * no longer has.
     *
     * `move_nodes_by` {lat, lng}: when the outline was moved as a whole, the
     * offices and rooms filed in the building move by the same offset, in the
     * same transaction (it is one building move, whoever placed each room).
     */
    public function update(Request $request, Building $building): JsonResponse
    {
        $user = $request->user();
        // An office (or college) housed in someone else's building, or in one nobody owns, saves only its doors.
        if (! $this->canEdit($user, $building) && $user->department_id !== null && ! $user->isOfficeStaff()
            && Building::staffedBy($user->department_id)->whereKey($building->id)->exists()) {
            return $this->updateHousedDoors($request, $building);
        }
        abort_unless($this->canEdit($user, $building), 403, 'You can only edit buildings of your own department.');

        if (! $user->isAdmin() && $request->has('department_id')
            && (int) $request->input('department_id') !== (int) $building->department_id) {
            abort(403, 'Only an admin can move a building to another department.');
        }

        // Doors belong to the building's department: its staff manage them, never an admin (a whole-
        // building move still carries the doors along, see below). No department yet: assign one first.
        // School / office label: the admin's (it follows the owning department when there is one).
        if (! $user->isAdmin() && $request->has('shared_department_ids')) {
            abort(403, 'Only an admin can share a building with another department.');
        }
        if (! $user->isAdmin() && $request->has('category') && $request->input('category') !== $building->category) {
            abort(403, 'Only an admin can change whether a building is a school or an office building.');
        }
        if (! $user->isAdmin() && $request->has('status') && $request->input('status') !== $building->status) {
            abort(403, 'Only an admin can mark a building completed or under construction.');
        }
        if (! $user->isAdmin() && $request->has('construction_style') && $request->input('construction_style') !== $building->construction_style) {
            abort(403, 'Only an admin can change the construction style.');
        }
        if (! $user->isAdmin() && $request->has('site_yard') && $request->input('site_yard') != $building->site_yard) {
            abort(403, 'Only an admin can move where a building site keeps its materials.');
        }
        // How it looks (Building Studio) is the department's, like its doors; an admin only for a building with none.
        if ($user->isAdmin() && $request->has('appearance') && $building->department_id !== null) {
            abort(403, 'How a building looks is decided by the department or office that runs it.');
        }
        // Doors, like the rooms: the owning department's; an admin's only for a building nobody owns (a court with
        // a few offices in it) and not while handing it to a department in the same save.
        if ($user->isAdmin() && $request->has('doors') && ($building->department_id !== null || $request->filled('department_id'))) {
            abort(403, 'Doors are managed by the staff of the department that owns this building.');
        }
        // Opening hours: the owning department's staff set them; an admin only for a building with none.
        if ($user->isAdmin() && $request->has('opening_hours') && $building->department_id !== null) {
            abort(403, self::HOURS_BELONG_TO_DEPARTMENT);
        }

        $validated = $this->validated($request, creating: false);
        $this->assertOfficeDoors($validated['doors'] ?? null, $building);
        // Admin moving the building to another department: hand the rooms and
        // routes inside over with it (default), or leave them with the old one.
        $transfer = $request->boolean('transfer_nodes', true);
        $shift = $request->validate([
            'transfer_nodes' => 'sometimes|boolean',
            'move_nodes_by' => 'sometimes|nullable|array',
            // A whole-building move is metres, never kilometres (0.005 deg ~ 550 m).
            'move_nodes_by.lat' => 'required_with:move_nodes_by|numeric|between:-0.005,0.005',
            'move_nodes_by.lng' => 'required_with:move_nodes_by|numeric|between:-0.005,0.005',
        ])['move_nodes_by'] ?? null;
        unset($validated['move_nodes_by'], $validated['transfer_nodes']);
        $sharedWith = $validated['shared_department_ids'] ?? null;
        unset($validated['shared_department_ids']);

        $building->fill($validated);
        $this->followOwner($building);

        // A whole-building move carries its doors along when the client did
        // not send them already moved.
        if ($shift && ! array_key_exists('doors', $validated) && is_array($building->doors)) {
            $building->doors = array_map(fn (array $d): array => [
                ...$d,
                'lat' => round($d['lat'] + (float) $shift['lat'], 7),
                'lng' => round($d['lng'] + (float) $shift['lng'], 7),
            ], $building->doors);
        }

        if ($building->isDirty('floors')) {
            $stranded = $building->nodes()
                ->where(fn ($q) => $q
                    ->where('floor_level', '>', $building->highestFloor())
                    ->orWhere('floor_level', '<', $building->lowestFloor()))
                ->count();

            if ($stranded > 0) {
                throw ValidationException::withMessages([
                    'floors' => ["{$stranded} node(s) in this building are on floors it would no longer have. Move them first."],
                ]);
            }
        }

        $handOver = $user->isAdmin() && $building->isDirty('department_id') && $transfer;
        $transferred = 0;

        $moved = DB::transaction(function () use ($building, $shift, $handOver, $sharedWith, &$transferred) {
            $building->save();
            if ($sharedWith !== null) {
                // Never "shared" with its own owner.
                $building->sharedDepartments()->sync(array_values(array_diff(array_map('intval', $sharedWith), [(int) $building->department_id])));
            }
            // The rooms of a department sharing the building stay theirs in a handover.
            $sharing = $building->sharedDepartments()->pluck('departments.id')->all();

            if (! $handOver && ! $shift) {
                return 0;
            }

            $nodes = $building->nodes()->get();
            foreach ($nodes as $node) {
                if ($handOver && $node->department_id !== $building->department_id && ! in_array($node->department_id, $sharing, true)) {
                    $node->department_id = $building->department_id;
                    $transferred++;
                }
                if ($shift) {
                    $node->latitude += (float) $shift['lat'];
                    $node->longitude += (float) $shift['lng'];
                }
                // Save once per affected node so model events and map versioning
                // still behave as for ordinary node edits.
                if ($node->isDirty()) {
                    $node->save();
                }
            }

            return $nodes->count();
        });

        return response()->json($this->present($building) + ['nodes_moved' => $moved, 'nodes_transferred' => $transferred]);
    }

    /**
     * An owned building is labelled by its department: a college's are school buildings, an office's
     * are office buildings. Only an unowned building keeps the label an admin gave it.
     */
    private function followOwner(Building $building): void
    {
        if ($building->department_id !== null) {
            $building->category = Department::whereKey($building->department_id)->value('kind') === 'office' ? 'office' : 'school';
        }
    }

    /**
     * Admins edit every building; staff edit the buildings their department runs (owns, or co-owns as a
     * college sharing it).
     */
    private function canEdit(User $user, Building $building): bool
    {
        return $user->isAdmin() || $building->runBy($user->department_id);
    }

    /**
     * Remove a building (admin only) together with every node filed under it: its rooms,
     * offices and indoor route nodes, on all floors. Their staircases go with them (the
     * node_links foreign keys cascade). One transaction, so nothing is left half-removed.
     */
    public function destroy(Request $request, Building $building): JsonResponse
    {
        abort_unless($request->user()->isAdmin(), 403);

        $removed = DB::transaction(function () use ($building): int {
            $count = $building->nodes()->delete();
            $building->delete();

            return $count;
        });

        return response()->json(['message' => 'Building deleted', 'nodes_deleted' => $removed]);
    }

    /**
     * @return array<string, mixed>
     */
    /**
     * Doors saved by a college or office housed in the building (Building::sharedDepartments): it adds, moves
     * and removes only its own offices' outside doors (each opening into one of its rooms). The building's
     * own entrances are its owner's, or, in an office building nobody owns, any housed office's.
     */
    private function updateHousedDoors(Request $request, Building $building): JsonResponse
    {
        $user = $request->user();
        abort_unless(array_keys($request->all()) === ['doors'], 403, 'You can only change the doors of your own offices in this building.');
        $validated = $request->validate(Arr::only($this->rules(false), ['doors', 'doors.*.lat', 'doors.*.lng', 'doors.*.width_m', 'doors.*.node_id']));
        $doors = $validated['doors'] ? BuildingDoors::normalize($validated['doors']) : [];
        $this->assertOfficeDoors($doors, $building);

        $key = fn (array $d): string => json_encode([$d['lat'], $d['lng'], $d['width_m'] ?? null, $d['node_id'] ?? null]);
        $before = array_map($key, BuildingDoors::normalize($building->doors ?? []));
        $after = array_map($key, $doors);
        $changed = [...array_diff($before, $after), ...array_diff($after, $before)];
        $rooms = $building->nodes()->whereIn('id', array_filter(array_map(fn (string $k): ?int => json_decode($k)[3], $changed)))->get()->keyBy('id');
        foreach ($changed as $door) {
            $nodeId = json_decode($door)[3];
            $mine = $nodeId === null
                ? $building->department_id === null
                : $building->managedBy($user->department_id, $rooms->get($nodeId)?->department_id);
            abort_unless($mine, 403, $nodeId === null
                ? 'The entrances of this building are managed by the department that owns it.'
                : 'You can only change the doors of your own offices.');
        }

        $building->doors = $doors ?: null;
        $building->save();

        return response()->json($this->present($building) + ['nodes_moved' => 0, 'nodes_transferred' => 0]);
    }

    /**
     * A door marked as an office's own must open into a room of this building (a new building has none yet).
     *
     * @param  list<array{lat: float, lng: float, width_m?: float, node_id?: int}>|null  $doors
     */
    private function assertOfficeDoors(?array $doors, ?Building $building): void
    {
        $ids = array_values(array_filter(array_column($doors ?? [], 'node_id')));
        if ($ids === []) {
            return;
        }
        $rooms = $building?->nodes()->where('type', 'location')->whereIn('id', $ids)->count() ?? 0;
        if ($rooms !== count($ids)) {
            throw ValidationException::withMessages(['doors' => ['An office door must open into a room of this building.']]);
        }
    }

    private function validated(Request $request, bool $creating): array
    {
        $validated = $request->validate($this->rules($creating));

        if (isset($validated['polygon'])) {
            $validated['polygon'] = GeoPoints::normalize($validated['polygon']);
        }
        if (array_key_exists('doors', $validated)) {
            $validated['doors'] = $validated['doors'] ? BuildingDoors::normalize($validated['doors']) : null;
        }
        if (array_key_exists('opening_hours', $validated)) {
            $validated['opening_hours'] = OpeningHours::normalize($validated['opening_hours']);
        }
        if (! empty($validated['site_yard'])) {
            $validated['site_yard'] = ['lat' => (float) $validated['site_yard']['lat'], 'lng' => (float) $validated['site_yard']['lng']];
        }

        return $validated;
    }

    /**
     * @return array<string, mixed>
     */
    private function rules(bool $creating): array
    {
        $required = $creating ? 'required' : 'sometimes|required';

        return [
            'name' => "{$required}|string|max:255",
            'short_name' => 'sometimes|nullable|string|max:32',
            'floors' => 'sometimes|integer|min:1|max:'.Building::MAX_FLOORS,
            'height_m' => 'sometimes|nullable|numeric|min:'.Building::MIN_HEIGHT_M.'|max:'.Building::MAX_HEIGHT_M,
            'status' => ['sometimes', Rule::in(Building::STATUSES)],
            'construction_style' => ['sometimes', Rule::in(Building::CONSTRUCTION_STYLES)],
            'site_yard' => 'sometimes|nullable|array',
            'site_yard.lat' => 'required_with:site_yard|numeric|between:-90,90',
            'site_yard.lng' => 'required_with:site_yard|numeric|between:-180,180',
            'category' => ['sometimes', Rule::in(Building::CATEGORIES)],
            'campus' => 'sometimes|in:A,B',
            'polygon' => "{$required}|array|min:3|max:500",
            'polygon.*.lat' => 'required|numeric|between:-90,90',
            'polygon.*.lng' => 'required|numeric|between:-180,180',
            'doors' => 'sometimes|nullable|array|max:'.Building::MAX_DOORS,
            'doors.*.lat' => 'required|numeric|between:-90,90',
            'doors.*.lng' => 'required|numeric|between:-180,180',
            'doors.*.width_m' => 'sometimes|nullable|numeric|between:'.BuildingDoors::MIN_DOOR_WIDTH_M.','.BuildingDoors::MAX_DOOR_WIDTH_M,
            // An office's own outside door: the room (in this building) it opens into.
            'doors.*.node_id' => 'sometimes|nullable|integer|distinct',
            'source' => ['sometimes', Rule::in(Building::SOURCES)],
            'osm_ref' => 'sometimes|nullable|string|max:64',
            'department_id' => 'sometimes|nullable|exists:departments,id',
            // Departments sharing the building (two colleges in one): admin only.
            'shared_department_ids' => 'sometimes|array|max:10',
            'shared_department_ids.*' => 'integer|distinct|exists:departments,id',
            ...OpeningHours::rules(),
            ...$this->appearanceRules(),
        ];
    }

    /**
     * Building Studio: how it looks outside. Only these keys are kept (array:... rejects any other).
     *
     * @return array<string, mixed>
     */
    private function appearanceRules(): array
    {
        $color = ['sometimes', 'nullable', 'regex:/^#[0-9a-fA-F]{6}$/'];

        return [
            'appearance' => 'sometimes|nullable|array:roof,walls,facade,windows,entrance,decor,items',
            'appearance.roof' => 'sometimes|array:style,color,material',
            'appearance.roof.style' => ['sometimes', Rule::in(Building::ROOF_STYLES)],
            'appearance.roof.color' => $color,
            'appearance.roof.material' => ['sometimes', Rule::in(Building::ROOF_MATERIALS)],
            'appearance.walls' => 'sometimes|array:color,accent,band',
            'appearance.walls.color' => $color,
            'appearance.walls.accent' => $color,
            'appearance.walls.band' => $color,
            'appearance.facade' => ['sometimes', Rule::in(Building::FACADES)],
            'appearance.windows' => 'sometimes|array:awning,frame',
            'appearance.windows.awning' => 'sometimes|boolean',
            'appearance.windows.frame' => $color,
            'appearance.entrance' => 'sometimes|array:canopy,canopyShape,color,sign,ramp,steps,door,doorColor',
            'appearance.entrance.canopy' => 'sometimes|boolean',
            'appearance.entrance.canopyShape' => ['sometimes', Rule::in(Building::CANOPY_SHAPES)],
            'appearance.entrance.color' => $color,
            'appearance.entrance.sign' => 'sometimes|nullable|string|max:'.Building::SIGN_MAX,
            'appearance.entrance.ramp' => 'sometimes|boolean',
            'appearance.entrance.steps' => 'sometimes|boolean',
            'appearance.entrance.door' => ['sometimes', Rule::in(Building::DOOR_STYLES)],
            'appearance.entrance.doorColor' => $color,
            'appearance.decor' => 'sometimes|array:planters,ac,tank,bunting',
            'appearance.decor.planters' => 'sometimes|boolean',
            'appearance.decor.ac' => 'sometimes|boolean',
            'appearance.decor.tank' => 'sometimes|boolean',
            'appearance.decor.bunting' => 'sometimes|boolean',
            'appearance.items' => 'sometimes|array|max:'.Building::MAX_ITEMS,
            'appearance.items.*' => 'required|array:id,type,edge,t,floor,y_offset,rx,rz,width_m,height_m,depth_m,color,accent,awning,label',
            'appearance.items.*.id' => 'required|string|max:32',
            'appearance.items.*.type' => ['required', Rule::in(Building::ITEM_TYPES)],
            'appearance.items.*.edge' => 'sometimes|integer|min:0|max:500',
            'appearance.items.*.t' => 'sometimes|numeric|between:0,1',
            'appearance.items.*.floor' => 'sometimes|integer|min:0|max:'.(Building::MAX_FLOORS - 1),
            'appearance.items.*.y_offset' => 'sometimes|numeric|between:-10,50',
            'appearance.items.*.rx' => 'sometimes|numeric|between:-500,500',
            'appearance.items.*.rz' => 'sometimes|numeric|between:-500,500',
            'appearance.items.*.width_m' => 'sometimes|numeric|between:0.2,30',
            'appearance.items.*.height_m' => 'sometimes|numeric|between:0.1,30',
            'appearance.items.*.depth_m' => 'sometimes|numeric|between:0.05,10',
            'appearance.items.*.color' => $color,
            'appearance.items.*.accent' => $color,
            'appearance.items.*.awning' => 'sometimes|boolean',
            'appearance.items.*.label' => 'sometimes|nullable|string|max:'.Building::SIGN_MAX,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function present(Building $building): array
    {
        return $building->load(['department:id,name,color', 'sharedDepartments:id,name,color,kind'])->loadCount('nodes')->toArray();
    }
}
